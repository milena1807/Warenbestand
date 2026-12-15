// Warenbestand-Dienst: Webserver für die Oberfläche + täglicher Abruf aus Lexware.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig, configStatus, ROOT } from './config.js';
import { Store } from './store.js';
import { Lexware } from './lexware.js';
import { Ki } from './ki.js';
import { syncAll, readPurchase, readIncome, notifyLow, scanPurchaseCodes } from './sync.js';
import { prepareReview, book, cancelReceipt, stock, addCorrection, SALE_COUNTS, today, openNames, mapName, applyAllNames, createArticle, updateArticle, mergeArticles, deleteArticle, saleArticle, codeIndex, resetMappings, saleDuplicates, purchaseDuplicates, markDuplicates, previewSale, addManualSale, deleteManualSale } from './bestand.js';
import { discord } from './discord.js';
import { Updater } from './update.js';

export function createApp({ cfg = loadConfig(), deps = {} } = {}) {
  const store = new Store(cfg.datenOrdner);
  const data = () => store.data;
  const makeLex = deps.lex || (() => new Lexware({ apiKey: cfg.lexwareApiKey, baseUrl: cfg.lexwareBaseUrl }));
  const makeKi = deps.ki || (() => new Ki({ apiKey: cfg.anthropicApiKey, model: cfg.kiModell, baseURL: cfg.anthropicBaseUrl || undefined }));
  let sync = { running: false, step: '', startedAt: null };
  const updater = deps.updater || new Updater({ cfg, root: deps.root || ROOT, log: (m) => store.log(m), isBusy: () => sync.running });

  async function runSync(trigger) {
    if (sync.running) return false;
    sync = { running: true, step: 'Start …', startedAt: new Date().toISOString() };
    store.log(`Abruf gestartet (${trigger})`);
    try {
      await syncAll({ store, cfg, lex: makeLex(), ki: makeKi(), progress: (s) => (sync.step = s) });
    } catch (e) {
      store.log(`Abruf abgebrochen: ${e.message}`);
      data().lastFetch = { at: new Date().toISOString(), ok: false, summary: `Abgebrochen: ${e.message}` };
      store.save();
      await discord(cfg.discordWebhookUrl, `⚠️ **Abruf aus Lexware fehlgeschlagen:** ${e.message}`, (m) => store.log(m));
    } finally {
      sync = { running: false, step: '', startedAt: null };
    }
    if (updater.state.status === 'wartet') updater.check({ force: true });
    return true;
  }

  // Täglicher Abruf zur eingestellten Uhrzeit (Ortszeit des Servers); holt verpasste Läufe nach
  function tick() {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const [h, m] = cfg.abrufUhrzeit.split(':');
    const due = `${h.padStart(2, '0')}:${m}`;
    if (hhmm >= due && data().lastAutoRun !== today() && !sync.running) {
      data().lastAutoRun = today();
      store.save();
      updater.check().then((u) => {
        if (u.status === 'installiert') {
          // Neustart steht bevor: Abruf nach dem Neustart nachholen
          data().lastAutoRun = null;
          store.save();
        } else runSync('täglich ' + cfg.abrufUhrzeit);
      });
    }
  }

  function state() {
    const d = data();
    const st = stock(d, cfg.startDatum);
    const sales = Object.values(d.sales).filter((s) => s.date >= cfg.startDatum || s.source === 'pdf').sort((a, b) => (a.date < b.date ? 1 : -1));
    const purchases = Object.values(d.purchases).sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      config: configStatus(cfg),
      version: updater.current(),
      update: updater.state,
      sync,
      lastFetch: d.lastFetch,
      lastCodeScan: d.lastCodeScan || null,
      settings: { autoBook: d.settings.autoBook, cnMode: d.settings.cnMode, useMins: !!d.settings.useMins },
      articles: st.map(({ mv, ...a }) => ({ ...a, mv })),
      sales: (() => {
        const idx = codeIndex(d);
        const dups = saleDuplicates(d);
        const byId = (id) => d.sales[id];
        return sales.slice(0, 400).map((x) => ({ ...x, dupOf: dups.has(x.id) ? `${byId(dups.get(x.id)).voucherNumber} (${byId(dups.get(x.id)).source === 'pdf' ? 'hochgeladen' : 'Lexware'}, ${String(byId(dups.get(x.id)).date).split('-').reverse().join('.')})` : null, notDup: !!d.settings.notDup?.[x.id], beforeStart: x.date < cfg.startDatum, lineItems: x.lineItems && x.lineItems.map((l) => ({ ...l, articleId: saleArticle(d, l, idx) ?? null })) }));
      })(),
      salesTotal: sales.length,
      salesCounted: sales.filter(SALE_COUNTS).length,
      purchases: (() => {
        const pd = purchaseDuplicates(d);
        return purchases.map((p) => ({ ...p, dupWith: pd.has(p.id) ? d.purchases[pd.get(p.id)]?.voucherNumber || d.purchases[pd.get(p.id)]?.extract?.invoiceNumber || '' : p.dupOf ? d.purchases[p.dupOf]?.voucherNumber || '' : null, review: p.extract && p.status !== 'keineWare' ? prepareReview(p.extract, d.articles, d.maps) : null }));
      })(),
      openNames: openNames(d, cfg.startDatum),
      saleMaps: Object.entries(d.saleMaps || {}).map(([key, m]) => ({ key, ...m })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      receipts: d.receipts.slice().reverse(),
      maps: d.maps,
      corrections: d.corrections.slice().reverse(),
    };
  }

  const routes = {
    'GET /api/state': () => state(),
    'POST /api/sync': () => {
      if (!cfg.lexwareApiKey) throw httpError(400, 'Noch kein Lexware-Schlüssel eingetragen.');
      if (sync.running) throw httpError(409, 'Ein Abruf läuft bereits.');
      runSync('Knopf');
      return { started: true };
    },
    'POST /api/maps/reset': async () => {
      if (sync.running) throw httpError(409, 'Bitte warten, bis der Abruf fertig ist.');
      const d = data();
      const file = path.join(store.backupDir, `vor-zuruecksetzen-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.writeFileSync(file, JSON.stringify(d));
      const r = await wrap(() => resetMappings(d));
      store.log(`Zuordnungen zurückgesetzt: ${JSON.stringify(r)} (Sicherung ${path.basename(file)})`);
      return r;
    },
    'POST /api/codes/scan': () => {
      if (!cfg.lexwareApiKey) throw httpError(400, 'Noch kein Lexware-Schlüssel eingetragen.');
      if (sync.running) throw httpError(409, 'Es läuft schon ein Abruf.');
      sync = { running: true, step: 'ASIN-Suche startet …', startedAt: new Date().toISOString() };
      scanPurchaseCodes({ store, lex: makeLex(), ki: makeKi(), progress: (s) => (sync.step = s) })
        .catch((e) => store.log(`ASIN-Suche abgebrochen: ${e.message}`))
        .finally(() => { sync = { running: false, step: '', startedAt: null }; });
      return { started: true };
    },
    'POST /api/names/map': async (b) => wrap(() => mapName(data(), b)),
    'POST /api/names/apply-all': async () => wrap(() => applyAllNames(data(), cfg.startDatum)),
    'POST /api/names/unmap': (b) => {
      delete data().saleMaps[b.key];
      store.save();
      return { ok: true };
    },
    'POST /api/article/create': async (b) => wrap(() => createArticle(data(), b)),
    'POST /api/article/update': async (b) => wrap(() => updateArticle(data(), b)),
    'POST /api/article/merge': async (b) => wrap(() => mergeArticles(data(), b)),
    'POST /api/article/delete': async (b) => wrap(() => deleteArticle(data(), b)),
    'POST /api/update/check': (b) => updater.check({ force: !!b.force }),
    'POST /api/settings': (b) => {
      if (typeof b.autoBook === 'boolean') data().settings.autoBook = b.autoBook;
      if (typeof b.useMins === 'boolean') data().settings.useMins = b.useMins;
      store.save();
      return { ok: true };
    },
    'POST /api/min': async (b) => {
      if (!data().articles.some((a) => a.id === b.articleId)) throw httpError(404, 'Artikel nicht gefunden.');
      const v = Math.max(0, Number(b.min) || 0);
      if (v) data().settings.mins[b.articleId] = v;
      else delete data().settings.mins[b.articleId];
      store.save();
      await notifyLow({ store, cfg });
      return { ok: true };
    },
    'POST /api/creditnote': (b) => {
      if (!data().sales[b.id]) throw httpError(404, 'Gutschrift nicht gefunden.');
      if (b.mode === 'price') data().settings.cnMode[b.id] = 'price';
      else delete data().settings.cnMode[b.id];
      store.save();
      return { ok: true };
    },
    'POST /api/book': async (b) => {
      if (b.purchaseId) {
        const p = data().purchases[b.purchaseId];
        if (!p) throw httpError(404, 'Beleg nicht gefunden.');
        if (p.status === 'gebucht') throw httpError(409, 'Dieser Beleg ist schon gebucht.');
      }
      let res;
      try {
        res = book(data(), b);
      } catch (e) {
        throw httpError(400, e.message);
      }
      store.save();
      store.log(`Gebucht: ${res.receipt.supplier} ${res.receipt.ref} (${res.receipt.kind}, ${res.receipt.lines.length} Pos., ${res.learned} Zuordnungen gelernt)`);
      await notifyLow({ store, cfg });
      return res;
    },
    'POST /api/receipt/cancel': (b) => {
      const r = cancelReceipt(data(), b.id);
      store.save();
      store.log(`Storniert: ${r.supplier} ${r.ref}`);
      return { ok: true };
    },
    'POST /api/purchase/status': (b) => {
      const p = data().purchases[b.id];
      if (!p) throw httpError(404, 'Beleg nicht gefunden.');
      if (!['verworfen', 'neu', 'keineWare'].includes(b.status) || p.status === 'gebucht') throw httpError(400, 'Status nicht möglich.');
      if (b.status === 'neu' && p.extract && p.extract.docType === 'keineWare') p.extract.docType = 'invoice';
      if (b.status === 'neu' && p.status === 'doppelt') { p.notDup = true; delete p.dupOf; }
      p.status = b.status;
      store.save();
      return { ok: true };
    },
    'POST /api/purchase/retry': async (b) => {
      const p = data().purchases[b.id];
      if (!p) throw httpError(404, 'Beleg nicht gefunden.');
      if (p.status === 'gebucht') throw httpError(409, 'Beleg ist schon gebucht. Erst die Buchung stornieren.');
      try {
        await readPurchase({ p, lex: makeLex(), ki: makeKi(), data: data() });
      } catch (e) {
        p.status = 'fehler';
        p.error = e.message;
        store.save();
        throw httpError(502, e.message);
      }
      store.save();
      return { ok: true };
    },
    'POST /api/sale/manual': async (b) => {
      const s = await wrap(() => addManualSale(data(), b));
      store.log(`Alte Rechnung erfasst: ${s.voucherNumber} ${s.contactName} (${s.lineItems.length} Positionen)`);
      return s;
    },
    'POST /api/sale/retry': async (b) => {
      const s = data().sales[b.id];
      if (!s || s.source !== 'lexbeleg') throw httpError(404, 'Beleg nicht gefunden.');
      try {
        await readIncome({ s, lex: makeLex(), ki: makeKi(), data: data() });
      } catch (e) {
        s.error = e.message;
        store.save();
        throw httpError(502, e.message);
      }
      store.save();
      await notifyLow({ store, cfg });
      return { ok: true };
    },
    'POST /api/sale/notdup': async (b) => {
      const s = data().sales[b.id];
      if (!s) throw httpError(404, 'Rechnung nicht gefunden.');
      data().settings.notDup = data().settings.notDup || {};
      if (b.value) data().settings.notDup[b.id] = true;
      else delete data().settings.notDup[b.id];
      return wrap(() => ({ ok: true }));
    },
    'POST /api/duplicates/check': async () => {
      const r = await wrap(() => markDuplicates(data()));
      store.log(`Prüfung auf doppelte Rechnungen: ${JSON.stringify(r)}`);
      return { purchases: r.purchases, bookedTwice: r.bookedTwice.length, sales: r.sales };
    },
    'POST /api/sale/delete': async (b) => wrap(() => deleteManualSale(data(), b)),
    'POST /api/map/update': (b) => {
      const m = data().maps[b.index];
      if (!m) throw httpError(404, 'Zuordnung nicht gefunden.');
      if (b.factor !== undefined) m.factor = Number(b.factor) > 0 ? Number(b.factor) : 1;
      if (b.articleId !== undefined) {
        if (b.articleId !== 'ignore' && !data().articles.some((a) => a.id === b.articleId)) throw httpError(400, 'Unbekannter Artikel.');
        m.articleId = b.articleId;
      }
      store.save();
      return { ok: true };
    },
    'POST /api/map/delete': (b) => {
      if (!data().maps[b.index]) throw httpError(404, 'Zuordnung nicht gefunden.');
      data().maps.splice(b.index, 1);
      store.save();
      return { ok: true };
    },
    'POST /api/correction': async (b) => {
      let c;
      try {
        c = addCorrection(data(), cfg.startDatum, b);
      } catch (e) {
        throw httpError(400, e.message);
      }
      store.save();
      store.log(`Zählung: Artikel ${c.articleId} gezählt ${c.counted} (Korrektur ${c.qty})`);
      await notifyLow({ store, cfg });
      return c;
    },
    'POST /api/correction/delete': (b) => {
      data().corrections = data().corrections.filter((c) => c.id !== b.id);
      store.save();
      return { ok: true };
    },
    'POST /api/discord/test': async () => {
      if (!cfg.discordWebhookUrl) throw httpError(400, 'Noch keine Discord-Webhook-Adresse eingetragen.');
      const ok = await discord(cfg.discordWebhookUrl, '👋 Testnachricht vom Warenbestand-Dienst.', (m) => store.log(m));
      if (!ok) throw httpError(502, 'Discord hat die Nachricht nicht angenommen. Webhook-Adresse prüfen.');
      return { ok: true };
    },
  };

  async function wrap(fn) {
    let r;
    try {
      r = fn();
    } catch (e) {
      throw httpError(400, e.message);
    }
    store.save();
    await notifyLow({ store, cfg });
    return r ?? { ok: true };
  }

  async function uploadPdf(req) {
    const buf = await readBody(req, 30 * 1024 * 1024);
    const ex = await makeKi().extract({ buffer: buf, contentType: req.headers['content-type'], articles: data().articles, fallbackDate: today() });
    store.log(`PDF hochgeladen und ausgelesen: ${ex.supplier} ${ex.invoiceNumber}`);
    return { extract: ex, review: prepareReview(ex, data().articles, data().maps) };
  }

  async function uploadSale(req) {
    const buf = await readBody(req, 30 * 1024 * 1024);
    const ex = await makeKi().extractSale({ files: [{ buffer: buf, contentType: req.headers['content-type'] }], articles: data().articles, fallbackDate: today() });
    store.log(`Alte Rechnung ausgelesen: ${ex.invoiceNumber} ${ex.customer}`);
    return { extract: previewSale(data(), ex), beforeStart: ex.date < cfg.startDatum, startDatum: cfg.startDatum };
  }

  const indexHtml = () => fs.readFileSync(path.join(ROOT, 'public', 'index.html'));

  const server = http.createServer(async (req, res) => {
    try {
      // Nur vom Server selbst erreichbar; Schutz gegen fremde Webseiten im selben Browser
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return send(res, 403, { error: 'Nur lokal erreichbar.' });
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
        return res.end(indexHtml());
      }
      if (req.method === 'POST' && req.headers['x-warenbestand'] !== '1') return send(res, 403, { error: 'Anfrage abgelehnt.' });
      if (req.method === 'POST' && url.pathname === '/api/upload') return send(res, 200, await uploadPdf(req));
      if (req.method === 'POST' && url.pathname === '/api/sale-upload') return send(res, 200, await uploadSale(req));
      const fn = routes[`${req.method} ${url.pathname}`];
      if (!fn) return send(res, 404, { error: 'Nicht gefunden.' });
      const body = req.method === 'POST' ? JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8') || '{}') : {};
      send(res, 200, await fn(body));
    } catch (e) {
      if (!e.status) store.log(`Fehler: ${e.stack || e.message}`);
      send(res, e.status || 500, { error: e.message || 'Unbekannter Fehler' });
    }
  });

  return { server, store, runSync, tick, state, cfg, updater };
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) {
        reject(httpError(413, 'Datei zu groß.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function main() {
  let app;
  try {
    app = createApp();
  } catch (e) {
    console.error('Start fehlgeschlagen:', e.message);
    process.exit(1);
  }
  const { server, store, tick, cfg, updater } = app;
  process.on('uncaughtException', (e) => store.log(`Unerwarteter Fehler: ${e.stack || e.message}`));
  process.on('unhandledRejection', (e) => store.log(`Unerwarteter Fehler: ${e?.stack || e}`));
  server.on('error', (e) => {
    store.log(`Webserver konnte nicht starten: ${e.message}`);
    process.exit(1);
  });
  server.listen(cfg.port, cfg.host, () => {
    // Nach einem Update: neue Version läuft, Sicherheitskopie wird nicht mehr gebraucht
    fs.rmSync(path.join(ROOT, 'daten', 'update-pending.json'), { force: true });
    const v = updater.current();
    store.log(`Warenbestand läuft: http://localhost:${cfg.port}  (Version ${v?.sha ? v.sha.slice(0, 7) : 'unbekannt'}; Abruf täglich ${cfg.abrufUhrzeit}; Lexware-Schlüssel ${cfg.lexwareApiKey ? 'vorhanden' : 'FEHLT'}, KI-Schlüssel ${cfg.anthropicApiKey ? 'vorhanden' : 'FEHLT'}, Discord ${cfg.discordWebhookUrl ? 'an' : 'aus'}, Updates ${cfg.githubToken && cfg.autoUpdate !== false ? 'an' : 'aus'})`);
  });
  // „localhost“ ist bei manchen Browsern (z. B. Safari) die IPv6-Adresse ::1 – dort zusätzlich lauschen
  if (cfg.host === '127.0.0.1') {
    const v6 = http.createServer((req, res) => server.emit('request', req, res));
    v6.on('error', (e) => store.log(`Hinweis: IPv6-localhost nicht verfügbar (${e.code || e.message})`));
    v6.listen(cfg.port, '::1');
  }
  // Ist der letzte Abruf fehlgeschlagen (z. B. falscher Schlüssel, inzwischen korrigiert), nach dem Start erneut versuchen
  if (!store.data.lastFetch || store.data.lastFetch.ok === false) store.data.lastAutoRun = null;
  if (cfg.lexwareApiKey) setTimeout(tick, 5000);
  setInterval(() => cfg.lexwareApiKey && tick(), 60_000);
}

// Direkt gestartet (node src/server.js)
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();

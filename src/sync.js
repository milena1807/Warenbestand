// Abruf aus Lexware: Artikel, Ausgangsrechnungen/Gutschriften (Abgang) und
// Eingangsbelege (PDF -> KI-Auslesung -> Eingangskorb oder automatisch buchen).
import { prepareReview, allKnown, book, stock, today, refreshArticles, openNames, saleLines, nz, codesFromPurchases, purchaseDuplicates, markDuplicates, backfillCosts } from './bestand.js';
import { discord } from './discord.js';

const day = (s) => String(s || '').slice(0, 10);

export async function syncAll({ store, cfg, lex, ki, progress = () => {} }) {
  const data = store.data;
  const log = (m) => store.log(m);
  const sum = { articles: 0, sales: 0, salesUpdated: 0, incomeNew: 0, purchasesNew: 0, review: [], autoBooked: [], noGoods: 0, errors: [] };

  progress('Artikel werden geladen …');
  const arts = await lex.articles();
  data.lexArticles = arts.map((a) => ({ id: a.id, articleNumber: a.articleNumber || '', title: a.title || '', unitName: a.unitName || '', gtin: a.gtin || '' }));
  refreshArticles(data);
  sum.articles = data.articles.length;
  store.save();

  progress('Ausgangsrechnungen werden geladen …');
  const salesList = await lex.voucherlist('invoice,creditnote', cfg.startDatum);
  sum.sales = salesList.length;
  let i = 0;
  for (const v of salesList) {
    i++;
    const known = data.sales[v.id];
    const entry = { id: v.id, kind: v.voucherType, voucherNumber: v.voucherNumber || '', date: day(v.voucherDate), status: v.voucherStatus, contactName: v.contactName || '', updatedDate: v.updatedDate, fmt: 2 };
    // fmt 2: Positionen mit Beschreibung (für ASIN/Artikelnummer) – ältere Einträge einmal neu holen
    if (known && known.updatedDate === v.updatedDate && known.lineItems && (known.fmt === 2 || !known.lineItems.length || v.voucherStatus === 'draft' || v.voucherStatus === 'voided')) continue;
    if (v.voucherStatus === 'draft' || v.voucherStatus === 'voided') {
      data.sales[v.id] = { ...entry, lineItems: known?.lineItems || null };
      continue;
    }
    progress(`Beleg ${i} von ${salesList.length}: ${v.voucherNumber || ''}`);
    const d = v.voucherType === 'creditnote' ? await lex.creditNote(v.id) : await lex.invoice(v.id);
    data.sales[v.id] = {
      ...entry,
      lineItems: (d.lineItems || []).map((l) => ({ id: l.id || null, type: l.type, name: l.name || '', description: String(l.description || '').slice(0, 500), quantity: Number(l.quantity) || 0, unitName: l.unitName || '' })),
    };
    sum.salesUpdated++;
    if (sum.salesUpdated % 20 === 0) store.save();
  }
  store.save();

  // Selbst erstellte Rechnungen, die als Einnahme-Beleg (PDF) in Lexware hochgeladen wurden
  let kiCount = 0;
  progress('Hochgeladene eigene Rechnungen werden geladen …');
  const incList = await lex.voucherlist('salesinvoice,salescreditnote', cfg.startDatum);
  sum.sales += incList.length;
  for (const v of incList) {
    const known = data.sales[v.id];
    if (known && known.status !== 'fehler') {
      if (known.status !== v.voucherStatus) known.status = v.voucherStatus; // z. B. storniert
      continue;
    }
    if (kiCount >= cfg.maxKiProAbruf) {
      sum.errors.push(`Mehr als ${cfg.maxKiProAbruf} neue Belege – Rest beim nächsten Abruf.`);
      break;
    }
    const s = {
      id: v.id,
      source: 'lexbeleg',
      voucherType: v.voucherType,
      kind: v.voucherType === 'salescreditnote' ? 'creditnote' : 'invoice',
      voucherNumber: v.voucherNumber || '',
      date: day(v.voucherDate),
      status: v.voucherStatus,
      contactName: v.contactName || '',
      updatedDate: v.updatedDate,
      lineItems: null,
    };
    data.sales[v.id] = s;
    if (v.voucherStatus === 'voided') continue;
    progress(`Eigene Rechnung ${v.voucherNumber || v.contactName || ''} wird ausgelesen …`);
    try {
      await readIncome({ s, lex, ki, data });
      kiCount++;
      if (!known) sum.incomeNew++;
    } catch (e) {
      s.status = 'fehler';
      s.lexStatus = v.voucherStatus;
      s.error = e.message;
      sum.errors.push(`Eigene Rechnung ${s.voucherNumber || s.contactName}: ${e.message}`);
      log(`Fehler beim Auslesen ${s.id}: ${e.message}`);
    }
    store.save();
  }

  progress('Eingangsbelege werden geladen …');
  const purList = await lex.voucherlist('purchaseinvoice,purchasecreditnote', cfg.startDatum);
  for (const v of purList) {
    const known = data.purchases[v.id];
    if (known && known.status !== 'fehler') continue; // schon bearbeitet
    if (v.voucherStatus === 'voided') continue;
    if (kiCount >= cfg.maxKiProAbruf) {
      sum.errors.push(`Mehr als ${cfg.maxKiProAbruf} neue Eingangsbelege – Rest beim nächsten Abruf.`);
      break;
    }
    const p = {
      id: v.id,
      kind: v.voucherType,
      voucherNumber: v.voucherNumber || '',
      date: day(v.voucherDate),
      contactName: v.contactName || '',
      total: v.totalAmount ?? null,
      fetchedAt: new Date().toISOString(),
      status: 'neu',
      extract: null,
      error: null,
    };
    data.purchases[v.id] = p;
    progress(`Eingangsbeleg ${v.voucherNumber || v.contactName || ''} wird ausgelesen …`);
    try {
      await readPurchase({ p, lex, ki, data });
      kiCount++;
    } catch (e) {
      p.status = 'fehler';
      p.error = e.message;
      sum.errors.push(`${p.contactName || 'Beleg'} ${p.voucherNumber}: ${e.message}`);
      log(`Fehler beim Auslesen ${p.id}: ${e.message}`);
      store.save();
      continue;
    }
    if (!known) sum.purchasesNew++;
    const dupOf = p.status === 'neu' && purchaseDuplicates(data).get(p.id);
    if (dupOf) {
      p.status = 'doppelt';
      p.dupOf = dupOf;
      sum.duplicates = (sum.duplicates || 0) + 1;
      log(`Doppelter Eingangsbeleg ${p.contactName} ${p.voucherNumber} (wie ${dupOf}) – nicht in den Eingangskorb`);
    } else if (p.status === 'keineWare') {
      sum.noGoods++;
    } else if (data.settings.autoBook && p.extract.docType === 'invoice') {
      const review = prepareReview(p.extract, data.articles, data.maps);
      if (allKnown(review) && review.lines.some((l) => l.articleId !== 'ignore')) {
        const { receipt } = book(data, { ...review, purchaseId: p.id }, { auto: true });
        sum.autoBooked.push({ p, receipt });
      } else sum.review.push(p);
    } else sum.review.push(p);
    store.save();
  }

  const dd = markDuplicates(data);
  sum.duplicates = (sum.duplicates || 0) + dd.purchases;
  sum.salesDuplicates = dd.sales;
  sum.bookedTwice = dd.bookedTwice.length;
  sum.openNames = openNames(data, cfg.startDatum).length;
  data.lastFetch = { at: new Date().toISOString(), ok: sum.errors.length === 0, summary: summaryText(sum), lexwareRequests: lex.requests };
  store.save();
  log(`Abruf fertig: ${data.lastFetch.summary}`);
  await notify({ store, cfg, sum });
  return sum;
}

// Beleg und alle seine Dateien (z. B. zwei einzeln hochgeladene Seiten) holen
async function voucherFiles(lex, id) {
  const v = await lex.voucher(id);
  const files = Array.isArray(v.files) ? v.files : [];
  if (!files.length) throw new Error('Kein PDF am Beleg in Lexware.');
  const ids = files.map((f) => (typeof f === 'string' ? f : f?.id || f?.documentFileId)).filter(Boolean).slice(0, 10);
  const docs = [];
  for (const fid of ids) {
    const f = await lex.file(fid);
    docs.push({ buffer: f.buffer, contentType: f.contentType });
  }
  return { v, docs };
}

export async function readIncome({ s, lex, ki, data }) {
  const { v, docs } = await voucherFiles(lex, s.id);
  if (!s.contactName && v.contactName) s.contactName = v.contactName;
  s.fileCount = docs.length;
  const ex = await ki.extractSale({ files: docs, articles: data.articles, fallbackDate: s.date || today() });
  if (!s.date) s.date = ex.date;
  if (!s.voucherNumber) s.voucherNumber = ex.invoiceNumber;
  if (!s.contactName) s.contactName = ex.customer;
  if (ex.docType === 'creditnote') s.kind = 'creditnote';
  s.invoiceNumber = ex.invoiceNumber;
  s.noGoods = ex.docType === 'keineWare' || !ex.lines.length;
  s.lineItems = s.noGoods ? [] : saleLines(ex.lines);
  if (s.status === 'fehler') s.status = s.lexStatus || 'open';
  s.error = null;
  s.readAt = new Date().toISOString();
  // Dieselbe Rechnung schon von Hand als PDF hochgeladen? Dann zählt nur der Lexware-Beleg.
  for (const o of Object.values(data.sales)) {
    if (o.source === 'pdf' && o.id !== s.id && ex.invoiceNumber && nz(o.voucherNumber) === nz(ex.invoiceNumber)) {
      delete data.sales[o.id];
      s.replacedManual = o.voucherNumber;
    }
  }
}

// Wareneingangsrechnungen, die vor der ASIN-Erkennung ausgelesen wurden, nochmal lesen und ASINs übernehmen
export async function scanPurchaseCodes({ store, lex, ki, progress = () => {} }) {
  const data = store.data;
  const todo = Object.values(data.purchases).filter((p) => p.status !== 'keineWare' && p.status !== 'verworfen' && (!p.extract || p.extract.lines.some((l) => !('asin' in l) || !('lineNet' in l))));
  let i = 0, errors = 0;
  for (const p of todo) {
    progress(`Wareneingangsrechnung ${++i} von ${todo.length} wird nach ASINs und Preisen durchsucht …`);
    const copy = { ...p };
    try {
      await readPurchase({ p: copy, lex, ki, data });
      p.extract = copy.extract;
      p.fileCount = copy.fileCount;
      p.error = null;
      if (p.status !== 'gebucht') p.status = copy.status;
    } catch (e) {
      errors++;
      store.log(`ASIN-Suche: ${p.contactName} ${p.voucherNumber}: ${e.message}`);
    }
    store.save();
  }
  const res = { reread: todo.length - errors, errors, ...codesFromPurchases(data), prices: backfillCosts(data) };
  data.lastCodeScan = { at: new Date().toISOString(), ...res };
  store.save();
  store.log(`ASIN-Suche fertig: ${JSON.stringify(res)}`);
  return res;
}

export async function readPurchase({ p, lex, ki, data }) {
  const { v, docs } = await voucherFiles(lex, p.id);
  if (!p.contactName && v.contactName) p.contactName = v.contactName;
  p.fileCount = docs.length;
  const ex = await ki.extract({ files: docs, articles: data.articles, fallbackDate: p.date || today() });
  if (p.kind === 'purchasecreditnote' && ex.docType === 'invoice') ex.docType = 'creditnote';
  if (!ex.supplier || ex.supplier === 'Unbekannter Lieferant') ex.supplier = p.contactName || ex.supplier;
  if (!ex.invoiceNumber) ex.invoiceNumber = p.voucherNumber;
  p.extract = ex;
  p.error = null;
  p.status = ex.docType === 'keineWare' || !ex.lines.length ? 'keineWare' : 'neu';
}

function summaryText(sum) {
  const parts = [`${sum.articles} Artikel`, `${sum.sales} Ausgangsbelege (${sum.salesUpdated + (sum.incomeNew || 0)} neu/geändert)`, `${sum.purchasesNew} neue Eingangsbelege`];
  if (sum.autoBooked.length) parts.push(`${sum.autoBooked.length} automatisch gebucht`);
  if (sum.review.length) parts.push(`${sum.review.length} zu prüfen`);
  if (sum.noGoods) parts.push(`${sum.noGoods} ohne Ware`);
  if (sum.duplicates) parts.push(`${sum.duplicates} doppelte Eingangsbelege aussortiert`);
  if (sum.salesDuplicates) parts.push(`${sum.salesDuplicates} doppelte Ausgangsrechnungen (zählen einmal)`);
  if (sum.bookedTwice) parts.push(`${sum.bookedTwice} Eingangsrechnungen doppelt gebucht – bitte prüfen`);
  if (sum.openNames) parts.push(`${sum.openNames} neue Bezeichnungen zuzuordnen`);
  if (sum.errors.length) parts.push(`${sum.errors.length} Fehler`);
  return parts.join(', ');
}

export async function notify({ store, cfg, sum }) {
  const url = cfg.discordWebhookUrl;
  const data = store.data;
  const log = (m) => store.log(m);
  if (sum?.review?.length) {
    await discord(url, `📥 **${sum.review.length} neue${sum.review.length === 1 ? 'r' : ''} Wareneingang zu prüfen**\n` + sum.review.map((p) => `• ${p.extract?.supplier || p.contactName} ${p.extract?.invoiceNumber || p.voucherNumber}`).join('\n'), log);
  }
  if (sum?.autoBooked?.length) {
    await discord(url, `✅ **Automatisch gebucht**\n` + sum.autoBooked.map(({ receipt: r }) => `• ${r.supplier} ${r.ref}: ${r.lines.length} Position${r.lines.length === 1 ? '' : 'en'}`).join('\n'), log);
  }
  const prevOpen = data.settings.lastOpenNames || 0;
  data.settings.lastOpenNames = sum?.openNames || 0;
  if (sum?.openNames > prevOpen) {
    await discord(url, `🏷️ **${sum.openNames} neue Artikelbezeichnung${sum.openNames === 1 ? '' : 'en'} aus Rechnungen** – bitte unter „Artikel“ zuordnen.`, log);
  }
  if (sum?.errors?.length) {
    await discord(url, `⚠️ **Probleme beim Abruf**\n` + sum.errors.slice(0, 10).map((e) => `• ${e}`).join('\n'), log);
  }
  await notifyLow({ store, cfg });
}

// Mindestbestand: jede Unterschreitung nur einmal melden, bis der Bestand wieder darüber liegt
export async function notifyLow({ store, cfg }) {
  const data = store.data;
  const st = stock(data, cfg.startDatum);
  const log = (m) => store.log(m);
  const list = (arr, fmt) => arr.slice(0, 20).map(fmt).join('\n') + (arr.length > 20 ? `\n… und ${arr.length - 20} weitere` : '');
  // Warnung, sobald ein Bestand unter 0 fällt (immer an)
  const negIds = new Set(st.filter((a) => a.qty < 0).map((a) => a.id));
  const negBefore = new Set(data.settings.negNotified || []);
  const neg = st.filter((a) => negIds.has(a.id) && !negBefore.has(a.id));
  data.settings.negNotified = [...negIds];
  // Mindestbestand nur, wenn eingeschaltet
  let fresh = [];
  if (data.settings.useMins) {
    const lowIds = new Set(st.filter((a) => a.low && a.qty >= 0).map((a) => a.id));
    const before = new Set(data.settings.lowNotified || []);
    fresh = st.filter((a) => lowIds.has(a.id) && !before.has(a.id));
    data.settings.lowNotified = [...lowIds];
  }
  store.save();
  if (neg.length)
    await discord(cfg.discordWebhookUrl, `⚠️ **Bestand unter 0**\n` + list(neg, (a) => `• ${a.articleNumber} ${a.title}: ${a.qty} ${a.unitName}`) + `\nBitte nachzählen und als Zählung eintragen.`, log);
  if (fresh.length)
    await discord(cfg.discordWebhookUrl, `🔻 **Mindestbestand erreicht**\n` + list(fresh, (a) => `• ${a.articleNumber} ${a.title}: ${a.qty} ${a.unitName} (min. ${a.min})`), log);
  return [...neg, ...fresh];
}

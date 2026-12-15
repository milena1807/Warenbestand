// Gesamtablauf mit nachgebauter Lexware-Schnittstelle und nachgebauter Claude-API (keine echten Schlüssel nötig).
process.env.NODE_ENV = 'test';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { Ki } from '../src/ki.js';
import { Lexware } from '../src/lexware.js';

const A = { ol: 'art-ol', ba: 'art-ba', es: 'art-es' };
const ARTICLES = [
  { id: A.ol, articleNumber: 'OL-500', title: 'Olivenöl 500 ml', unitName: 'Flasche', gtin: '', type: 'PRODUCT' },
  { id: A.ba, articleNumber: 'BA-250', title: 'Balsamico 250 ml', unitName: 'Flasche', gtin: '4000000000001', type: 'PRODUCT' },
  { id: A.es, articleNumber: 'ES-1K', title: 'Espresso 1 kg', unitName: 'Beutel', gtin: '', type: 'PRODUCT' },
];
const li = (id, q) => ({ id, type: 'material', name: 'x', quantity: q, unitName: 'Stk' });
const SALES = {
  inv1: { voucherType: 'invoice', voucherStatus: 'paid', voucherNumber: 'RE-1', voucherDate: '2026-02-01T00:00:00.000+01:00', lineItems: [li(A.ol, 10), li(A.ba, 2), { type: 'custom', name: 'Versand', quantity: 1 }] },
  inv2: { voucherType: 'invoice', voucherStatus: 'draft', voucherNumber: '', voucherDate: '2026-03-01T00:00:00.000+01:00', lineItems: [li(A.ol, 99)] },
  inv3: { voucherType: 'invoice', voucherStatus: 'voided', voucherNumber: 'RE-3', voucherDate: '2026-03-02T00:00:00.000+01:00', lineItems: [li(A.ol, 99)] },
  cn1: { voucherType: 'creditnote', voucherStatus: 'open', voucherNumber: 'GS-1', voucherDate: '2026-03-05T00:00:00.000+01:00', lineItems: [li(A.ol, 1)] },
};
const PURCHASES = {
  p1: { voucherType: 'purchaseinvoice', voucherStatus: 'open', voucherNumber: 'ER-1', contactName: 'Oliva GmbH', voucherDate: '2026-02-10T00:00:00.000+01:00', files: ['f1', { id: 'f1-seite2' }] },
  p2: { voucherType: 'purchaseinvoice', voucherStatus: 'unchecked', voucherNumber: 'T-9', contactName: 'Telekom', voucherDate: '2026-02-11T00:00:00.000+01:00', files: ['f2'] },
  p3: { voucherType: 'purchaseinvoice', voucherStatus: 'open', voucherNumber: '', contactName: 'Oliva GmbH', voucherDate: '2026-02-12T00:00:00.000+01:00', files: [] },
};
const EXTRACTS = {
  f1: { docType: 'invoice', supplier: 'Oliva GmbH', invoiceNumber: 'ER-1', date: '2026-02-10', lines: [
    { artNo: 'OVX-12', gtin: '', name: 'Olio 0,5 L Karton 12', quantity: 3, unit: 'Karton', factor: 12, suggestedArticleNumber: 'OL-500' },
    { artNo: '', gtin: '4000000000001', name: 'Aceto Balsamico', quantity: 6, unit: 'Fl', factor: 1, suggestedArticleNumber: '' },
    { artNo: '', gtin: '', name: 'Transportpauschale', quantity: 1, unit: 'pausch', factor: 1, suggestedArticleNumber: '' },
  ] },
  f2: { docType: 'keineWare', supplier: 'Telekom', invoiceNumber: 'T-9', date: '2026-02-11', lines: [] },
  f4: { docType: 'invoice', supplier: 'Oliva GmbH', invoiceNumber: 'ER-2', date: '2026-04-01', lines: [
    { artNo: 'OVX-12', gtin: '', name: 'Olio 0,5 L Karton 12', quantity: 1, unit: 'Karton', factor: 12, suggestedArticleNumber: '' },
    { artNo: '', gtin: '', name: 'Fracht', quantity: 1, unit: '', factor: 1, suggestedArticleNumber: '' },
  ] },
};

function lexwareMock() {
  let hits = 0;
  const srv = http.createServer((req, res) => {
    hits++;
    const u = new URL(req.url, 'http://x');
    if (req.headers.authorization !== 'Bearer test-key') { res.writeHead(401); return res.end(); }
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/v1/articles') return json({ content: ARTICLES, totalPages: 1, last: true });
    if (u.pathname === '/v1/voucherlist') {
      const types = u.searchParams.get('voucherType').split(',');
      assert.equal(u.searchParams.get('voucherStatus'), 'any');
      const src = { ...SALES, ...PURCHASES };
      const content = Object.entries(src).filter(([, v]) => types.includes(v.voucherType)).map(([id, v]) => ({ id, voucherType: v.voucherType, voucherStatus: v.voucherStatus, voucherNumber: v.voucherNumber, voucherDate: v.voucherDate, updatedDate: v.updatedDate || '2026-01-01', contactName: v.contactName || 'Kunde', totalAmount: 1 }));
      return json({ content, totalPages: 1, last: true });
    }
    let m;
    if ((m = u.pathname.match(/^\/v1\/(invoices|credit-notes)\/(.+)$/))) return json(SALES[m[2]]);
    if ((m = u.pathname.match(/^\/v1\/vouchers\/(.+)$/))) return json(PURCHASES[m[1]] || SALES[m[1]]);
    if ((m = u.pathname.match(/^\/v1\/files\/(.+)$/))) { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4 ' + m[1]); }
    res.writeHead(404); res.end();
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, url: `http://127.0.0.1:${srv.address().port}`, hits: () => hits })));
}

const kiCalls = [];
const fakeKi = { extract: async ({ files }) => {
  kiCalls.push(files.length);
  const id = files[0].buffer.toString().split(' ')[1];
  if (!EXTRACTS[id]) throw new Error('unbekannt');
  return JSON.parse(JSON.stringify(EXTRACTS[id]));
}, extractSale: async ({ files }) => files[0].buffer.toString().includes('fs') ? ({
  docType: files[0].buffer.toString().includes('fs2') ? 'keineWare' : 'invoice', customer: 'Stammkunde', invoiceNumber: 'EIG-1', date: '2026-02-20',
  lines: files[0].buffer.toString().includes('fs2') ? [] : [{ artNo: 'OL-500', gtin: '', asin: '', name: 'Olivenöl', quantity: 4, unit: 'Flasche' }, { artNo: '', gtin: '', asin: '', name: 'Teelicht rot', quantity: 2, unit: 'Stück' }],
}) : ({
  docType: 'invoice', customer: 'Altkunde', invoiceNumber: 'ALT-7', date: files[0].buffer.toString().includes('2025') ? '2025-11-02' : '2026-01-15',
  lines: [{ artNo: '', gtin: '', asin: 'B0TEST1234', name: 'Bambusbrett', quantity: 2, unit: 'Stück' }, { artNo: '', gtin: '', asin: '', name: 'Unbekanntes Ding', quantity: 1, unit: 'Stück' }],
}) };

async function setup() {
  const lx = await lexwareMock();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
  const cfg = { lexwareApiKey: 'test-key', anthropicApiKey: 'x', discordWebhookUrl: '', port: 0, host: '127.0.0.1', abrufUhrzeit: '06:00', startDatum: '2026-01-01', datenOrdner: dir, maxKiProAbruf: 400 };
  const app = createApp({ cfg, deps: { lex: () => new Lexware({ apiKey: 'test-key', baseUrl: lx.url, minIntervalMs: 0 }), ki: () => fakeKi } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${app.server.address().port}`;
  const call = async (p, body) => {
    const res = await fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Warenbestand': '1' }, body: JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) throw Object.assign(new Error(j.error), { status: res.status });
    return j;
  };
  const close = () => { app.server.close(); lx.srv.close(); };
  return { app, call, close, base, lx, dir };
}
const qty = (st, id) => st.articles.find((a) => a.id === id).qty;

test('Abruf, Prüfen, Buchen, Lernen, automatisch buchen, Stornieren, Zählung', async () => {
  const t = await setup();
  try {
    await t.app.runSync('test');
    let st = await t.call('/api/state');
    assert.equal(st.articles.length, 3);
    assert.ok(st.lastFetch.ok === false, 'p3 ohne PDF ergibt einen Fehler');
    // Abgang: nur RE-1 (Entwurf und storniert zählen nicht), Gutschrift +1 als Rückware
    assert.equal(qty(st, A.ol), -10 + 1);
    assert.equal(qty(st, A.ba), -2);

    // Gutschrift auf Preiskorrektur umstellen
    await t.call('/api/creditnote', { id: 'cn1', mode: 'price' });
    st = await t.call('/api/state');
    assert.equal(qty(st, A.ol), -10);

    const p1 = st.purchases.find((p) => p.id === 'p1');
    const p2 = st.purchases.find((p) => p.id === 'p2');
    const p3 = st.purchases.find((p) => p.id === 'p3');
    assert.equal(p2.status, 'keineWare');
    assert.equal(p3.status, 'fehler');
    assert.equal(p1.status, 'neu');
    assert.equal(p1.fileCount, 2, 'beide Dateien des Belegs gelesen');
    assert.ok(kiCalls.includes(2), 'KI bekommt alle Dateien in einer Anfrage');
    // Neu auslesen geht auch bei schon ausgelesenen Belegen
    await t.call('/api/purchase/retry', { id: 'p1' });
    st = await t.call('/api/state');
    const rv = p1.review;
    assert.equal(rv.lines[0].articleId, A.ol); // KI-Vorschlag
    assert.equal(rv.lines[0].state, 'suggest');
    assert.equal(rv.lines[1].articleId, A.ba); // über GTIN
    assert.equal(rv.lines[2].state, 'cost');

    const r = await t.call('/api/book', { ...rv, purchaseId: 'p1' });
    assert.equal(r.learned, 2);
    st = await t.call('/api/state');
    assert.equal(qty(st, A.ol), -10 + 36);
    assert.equal(qty(st, A.ba), -2 + 6);
    assert.equal(st.purchases.find((p) => p.id === 'p1').status, 'gebucht');
    await assert.rejects(t.call('/api/book', { ...rv, purchaseId: 'p1' }), /schon gebucht/);

    // Neue Rechnung, alles bekannt, automatisch buchen an
    await t.call('/api/settings', { autoBook: true });
    PURCHASES.p4 = { voucherType: 'purchaseinvoice', voucherStatus: 'open', voucherNumber: 'ER-2', contactName: 'Oliva GmbH', voucherDate: '2026-04-01T00:00:00.000+01:00', files: ['f4'] };
    await t.app.runSync('test');
    st = await t.call('/api/state');
    assert.equal(st.purchases.find((p) => p.id === 'p4').status, 'gebucht');
    assert.equal(qty(st, A.ol), -10 + 36 + 12);
    assert.ok(st.receipts[0].auto);

    // Stornieren -> Beleg wieder im Eingangskorb
    await t.call('/api/receipt/cancel', { id: st.receipts[0].id });
    st = await t.call('/api/state');
    assert.equal(st.purchases.find((p) => p.id === 'p4').status, 'neu');
    assert.equal(qty(st, A.ol), 26);

    // Mindestbestand und Zählung
    await t.call('/api/min', { articleId: A.ba, min: 5 });
    st = await t.call('/api/state');
    assert.equal(st.articles.find((a) => a.id === A.ba).low, true);
    await t.call('/api/correction', { articleId: A.ol, counted: 40, date: '2026-12-11' });
    st = await t.call('/api/state');
    assert.equal(qty(st, A.ol), 40);

    // Bereits verarbeitete Belege werden nicht erneut ausgelesen; Fehlerbeleg wird erneut versucht
    PURCHASES.p3.files = ['f4'];
    await t.app.runSync('test');
    st = await t.call('/api/state');
    // jetzt ausgelesen: gleiche Rechnung ER-2 wie p4 -> doppelt, nicht im Eingangskorb
    const p3b = st.purchases.find((p) => p.id === 'p3');
    assert.equal(p3b.status, 'doppelt');
    assert.equal(p3b.dupWith, 'ER-2');
    assert.match(st.lastFetch.summary, /1 doppelte Eingangsbelege/);
    // „doch prüfen“ hebt die Markierung dauerhaft auf
    await t.call('/api/purchase/status', { id: 'p3', status: 'neu' });
    await t.app.runSync('test');
    st = await t.call('/api/state');
    assert.equal(st.purchases.find((p) => p.id === 'p3').status, 'neu');

    // Daten liegen in daten.json, Sicherung vorhanden
    assert.ok(fs.existsSync(path.join(t.dir, 'daten.json')));
    assert.equal(fs.readdirSync(path.join(t.dir, 'sicherung')).length, 1);
  } finally {
    delete PURCHASES.p4;
    PURCHASES.p3.files = [];
    t.close();
  }
});

test('Schutz: nur localhost, POST nur mit Kopfzeile', async () => {
  const t = await setup();
  try {
    const port = t.app.server.address().port;
    let res = await fetch(`http://127.0.0.1:${port}/api/sync`, { method: 'POST' });
    assert.equal(res.status, 403);
    res = await new Promise((r) => http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: 'boese.example' } }, r));
    assert.equal(res.statusCode, 403);
    res = await fetch(`${t.base}/`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Warenbestand/);
    // Schlüssel tauchen in der Oberfläche nie auf
    const st = await t.call('/api/state');
    assert.ok(!JSON.stringify(st).includes('test-key'));
  } finally {
    t.close();
  }
});

test('Lexware: falscher Schlüssel ergibt verständliche Meldung', async () => {
  const lx = await lexwareMock();
  try {
    const l = new Lexware({ apiKey: 'falsch', baseUrl: lx.url, minIntervalMs: 0 });
    await assert.rejects(l.articles(), /lehnt den API-Schlüssel ab/);
  } finally {
    lx.srv.close();
  }
});

test('KI: Anfrage an die Claude-API hat PDF-Block, Schema und Fallback', async () => {
  let seen;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen = { url: req.url, headers: req.headers, body: JSON.parse(b) };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: 'text', text: JSON.stringify({ docType: 'invoice', supplier: 'X', invoiceNumber: '1', date: 'kaputt', lines: [{ artNo: '', gtin: '40-00', name: 'A', quantity: '2', unit: 'St', factor: 0, suggestedArticleNumber: '' }] }) }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const ki = new Ki({ apiKey: 'sk-test', baseURL: `http://127.0.0.1:${srv.address().port}` });
    const ex = await ki.extract({ buffer: Buffer.from('%PDF-1.4 test'), contentType: 'application/pdf', articles: ARTICLES, fallbackDate: '2026-05-05' });
    assert.equal(seen.body.model, 'claude-opus-5-5');
    assert.equal(seen.body.fallbacks, 'default');
    assert.match(seen.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.equal(seen.body.output_config.format.type, 'json_schema');
    assert.equal(seen.body.messages[0].content[0].type, 'document');
    assert.match(seen.body.messages[0].content[1].text, /OL-500: Olivenöl 500 ml/);
    assert.equal(ex.date, '2026-05-05');
    assert.equal(ex.lines[0].quantity, 2);
    assert.equal(ex.lines[0].factor, 1);
    assert.equal(ex.lines[0].gtin, '4000');
  } finally {
    srv.close();
  }
});

test('Alte Rechnungen als PDF: auslesen, Nummer erkennt Artikel, speichern, löschen', async () => {
  const t = await setup();
  try {
    await t.app.runSync('test');
    let st = await t.call('/api/state');
    const before = qty(st, A.ba);
    // ASIN am (Lexware-)Artikel geht nicht – eigener Artikel mit ASIN anlegen
    const own = await t.call('/api/article/create', { title: 'Bambusbrett groß', unitName: 'Stück', codes: 'b0test1234' });
    const up = await (await fetch(t.base + '/api/sale-upload', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Warenbestand': '1' }, body: '%PDF-1.4 alt' })).json();
    assert.equal(up.beforeStart, false);
    assert.equal(up.extract.lines[0].articleId, own.id);
    assert.equal(up.extract.lines[0].by, 'Nummer');
    assert.equal(up.extract.lines[1].articleId, null);
    const s = await t.call('/api/sale/manual', up.extract);
    st = await t.call('/api/state');
    assert.equal(qty(st, own.id), -2);
    assert.equal(qty(st, A.ba), before);
    assert.ok(st.openNames.some((e) => e.name === 'Unbekanntes Ding'));
    // Doppelte Nummer wird gemeldet
    const up2 = await (await fetch(t.base + '/api/sale-upload', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Warenbestand': '1' }, body: '%PDF-1.4 alt' })).json();
    assert.match(up2.extract.duplicate, /ALT-7/);
    // vor dem Startdatum: angezeigt, zählt nicht
    const up3 = await (await fetch(t.base + '/api/sale-upload', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Warenbestand': '1' }, body: '%PDF-1.4 2025' })).json();
    assert.equal(up3.beforeStart, true);
    await t.call('/api/sale/manual', { ...up3.extract, invoiceNumber: 'ALT-1' });
    st = await t.call('/api/state');
    assert.equal(qty(st, own.id), -2);
    assert.ok(st.sales.some((x) => x.voucherNumber === 'ALT-1' && x.beforeStart));
    // Lexware-Belege lassen sich nicht löschen, hochgeladene schon
    await assert.rejects(t.call('/api/sale/delete', { id: 'inv1' }), /Nur hochgeladene/);
    await t.call('/api/sale/delete', { id: s.id });
    st = await t.call('/api/state');
    assert.equal(qty(st, own.id), 0);
    // Abruf überschreibt hochgeladene Rechnungen nicht
    await t.app.runSync('test');
    st = await t.call('/api/state');
    assert.ok(st.sales.some((x) => x.voucherNumber === 'ALT-1'));
  } finally {
    t.close();
  }
});

test('KI: mehrere Dateien in einer Anfrage, alte Rechnung mit ASIN', async () => {
  let seen;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen = JSON.parse(b);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: 'text', text: JSON.stringify({ docType: 'invoice', customer: 'K', invoiceNumber: '12', date: '2025-10-01', lines: [{ artNo: 'X-1', gtin: '', asin: ' b0abc12345 ', name: 'Teil', quantity: 3, unit: 'Stk' }] }) }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const ki = new Ki({ apiKey: 'sk-test', baseURL: `http://127.0.0.1:${srv.address().port}` });
    const ex = await ki.extractSale({ files: [{ buffer: Buffer.from('%PDF-1.4 a'), contentType: 'application/pdf' }, { buffer: Buffer.from('x'), contentType: 'image/png' }], articles: ARTICLES, fallbackDate: '2026-05-05' });
    assert.equal(seen.messages[0].content[0].type, 'document');
    assert.equal(seen.messages[0].content[1].type, 'image');
    assert.match(seen.messages[0].content.at(-1).text, /alle Seiten|ALLE Seiten/i);
    assert.equal(ex.lines[0].asin, 'B0ABC12345');
    assert.equal(ex.date, '2025-10-01');
  } finally {
    srv.close();
  }
});

test('Selbst erstellte Rechnungen, als Einnahme-Beleg in Lexware hochgeladen, zählen als Warenausgang', async () => {
  SALES.ein1 = { voucherType: 'salesinvoice', voucherStatus: 'open', voucherNumber: '', contactName: 'Stammkunde', voucherDate: '2026-02-20T00:00:00.000+01:00', files: ['fs1', 'fs1-s2'] };
  SALES.ein2 = { voucherType: 'salesinvoice', voucherStatus: 'paid', voucherNumber: 'Z-1', contactName: 'Bank', voucherDate: '2026-02-21T00:00:00.000+01:00', files: ['fs2'] };
  const t = await setup();
  try {
    await t.app.runSync('test');
    let st = await t.call('/api/state');
    const e1 = st.sales.find((x) => x.id === 'ein1');
    assert.equal(e1.source, 'lexbeleg');
    assert.equal(e1.voucherNumber, 'EIG-1');
    assert.equal(e1.fileCount, 2);
    assert.equal(e1.lineItems.length, 2);
    assert.equal(st.sales.find((x) => x.id === 'ein2').noGoods, true);
    assert.ok(st.openNames.some((e) => e.name === 'Teelicht rot'));
    const ol = A.ol;
    const before = qty(st, ol);
    // Lexware-Artikel OL-500 wird über die Artikelnummer erkannt
    assert.equal(e1.lineItems[0].articleId, ol);
    // nicht erneut ausgelesen beim nächsten Abruf, Storno in Lexware wird übernommen
    SALES.ein1.voucherStatus = 'voided';
    await t.app.runSync('test');
    st = await t.call('/api/state');
    assert.equal(qty(st, ol), before + 4);
    SALES.ein1.voucherStatus = 'open';
    await t.app.runSync('test');
    await t.call('/api/sale/retry', { id: 'ein1' });
    st = await t.call('/api/state');
    assert.equal(qty(st, ol), before);
  } finally {
    delete SALES.ein1;
    delete SALES.ein2;
    t.close();
  }
});

test('Neu anfangen: Zuordnungen löschen, ASINs aus Wareneingangsrechnungen suchen', async () => {
  const t = await setup();
  try {
    await t.app.runSync('test');
    let st = await t.call('/api/state');
    const p1 = st.purchases.find((p) => p.id === 'p1');
    await t.call('/api/book', { ...p1.review, purchaseId: 'p1' });
    await t.call('/api/article/create', { title: 'Unbenutzt', unitName: 'Stück' });
    st = await t.call('/api/state');
    assert.ok(st.maps.length > 0);
    const r = await t.call('/api/maps/reset', {});
    assert.equal(r.articles, 1);
    assert.equal(r.receipts, 1);
    st = await t.call('/api/state');
    assert.equal(st.maps.length, 0);
    assert.equal(st.saleMaps.length, 0);
    assert.equal(st.receipts.length, 0, 'Buchungen storniert');
    assert.equal(st.purchases.find((p) => p.id === 'p1').status, 'neu');
    assert.ok(fs.readdirSync(path.join(t.dir, 'sicherung')).some((f) => f.startsWith('vor-zuruecksetzen-')));
    // ASIN-Suche: alte Auslesungen ohne ASIN-Feld werden neu gelesen
    const d = t.app.store.data;
    for (const p of Object.values(d.purchases)) if (p.extract) for (const l of p.extract.lines) delete l.asin;
    EXTRACTS.f1.lines[0].asin = 'B0OLIVE500';
    EXTRACTS.f1.lines.push({ artNo: '', gtin: '', asin: 'B0NEUNEU01', name: 'Neuer Artikel vom Lieferanten', quantity: 1, unit: 'Stk', factor: 1, suggestedArticleNumber: '' });
    await t.call('/api/codes/scan', {});
    for (let i = 0; i < 50 && (await t.call('/api/state')).sync.running; i++) await new Promise((res) => setTimeout(res, 50));
    st = await t.call('/api/state');
    assert.equal(st.lastCodeScan.found, 2);
    assert.equal(st.lastCodeScan.created, 2);
    assert.ok(st.articles.some((a) => (a.codes || []).includes('B0NEUNEU01')));
    assert.equal(st.purchases.find((p) => p.id === 'p1').status, 'neu');
    // Prüfmaske erkennt die Position jetzt über die ASIN
    assert.equal(st.purchases.find((p) => p.id === 'p1').review.lines[0].state, 'code');
  } finally {
    delete EXTRACTS.f1.lines[0].asin;
    EXTRACTS.f1.lines.pop();
    t.close();
  }
});

test('Doppelte Ausgangsrechnungen zählen nur einmal', async () => {
  const t = await setup();
  try {
    await t.app.runSync('test');
    let st = await t.call('/api/state');
    const before = qty(st, A.ol);
    // RE-1 aus Lexware nochmal als PDF hochgeladen
    await t.call('/api/sale/manual', { docType: 'invoice', invoiceNumber: 'RE 1', date: '2026-02-01', customer: 'K', lines: [{ name: 'Olivenöl', artNo: 'OL-500', quantity: 10, unit: 'Fl' }] });
    st = await t.call('/api/state');
    assert.equal(qty(st, A.ol), before, 'zählt nicht doppelt');
    const dup = st.sales.find((x) => x.source === 'pdf');
    assert.match(dup.dupOf, /RE-1 \(Lexware/);
    const r = await t.call('/api/duplicates/check', {});
    assert.equal(r.sales, 1);
    // „zählt doch“
    await t.call('/api/sale/notdup', { id: dup.id, value: true });
    st = await t.call('/api/state');
    assert.equal(qty(st, A.ol), before - 10);
  } finally {
    t.close();
  }
});

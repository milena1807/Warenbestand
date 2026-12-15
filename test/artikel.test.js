// Eigene Artikel aus Freitext-Rechnungspositionen
process.env.NODE_ENV = 'test';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY } from '../src/store.js';
import { openNames, applyAllNames, mapName, stock, similarity, mergeArticles, deleteArticle, refreshArticles, book, saleKey } from '../src/bestand.js';

const cu = (name, q, unitName = 'Stück') => ({ id: null, type: 'custom', name, quantity: q, unitName });
function data() {
  const d = EMPTY();
  d.sales = {
    r1: { id: 'r1', kind: 'invoice', voucherNumber: 'RE-1', date: '2026-02-01', status: 'paid', contactName: 'A', lineItems: [cu('Olivenöl nativ extra 500ml', 10, 'Flasche'), cu('Versandkosten', 1), { type: 'text', name: 'Danke für Ihren Einkauf', quantity: 0 }] },
    r2: { id: 'r2', kind: 'invoice', voucherNumber: 'RE-2', date: '2026-02-03', status: 'open', contactName: 'B', lineItems: [cu('Olivenöl nativ extra 500 ml', 5, 'Flasche'), cu('Olivenöl nativ extra 250 ml', 4, 'Flasche'), cu('Rabatt 10 %', 1)] },
    r3: { id: 'r3', kind: 'invoice', voucherNumber: 'RE-3', date: '2026-02-04', status: 'paid', contactName: 'C', lineItems: [cu('Oliven-Öl Nativ Extra 500 ml', 2, 'Flasche'), cu('Blütenhonig 500g', 3, 'Glas')] },
    g1: { id: 'g1', kind: 'creditnote', voucherNumber: 'GS-1', date: '2026-02-05', status: 'open', contactName: 'B', lineItems: [cu('Olivenöl nativ extra 500 ml', 1, 'Flasche')] },
    d1: { id: 'd1', kind: 'invoice', voucherNumber: '', date: '2026-02-06', status: 'draft', contactName: 'D', lineItems: [cu('Entwurfsartikel', 9)] },
  };
  refreshArticles(d);
  return d;
}

test('Schreibweisen: gleiche Bezeichnung mit/ohne Leerzeichen ist derselbe Schlüssel, andere Größe ist anders', () => {
  assert.equal(saleKey('Olivenöl nativ extra 500ml'), saleKey('Olivenöl  nativ extra 500 ml'));
  assert.equal(similarity('Olivenöl 500 ml', 'Olivenöl 250 ml'), 0);
  assert.ok(similarity('Oliven-Öl Nativ Extra 500 ml', 'Olivenöl nativ extra 500 ml') >= 0.6);
});

test('Offene Bezeichnungen, alle übernehmen, Bestand aus Freitext-Rechnungen', () => {
  const d = data();
  const open = openNames(d, '2026-01-01');
  const names = open.map((e) => e.name);
  assert.ok(!names.includes('Entwurfsartikel'), 'Entwürfe zählen nicht');
  assert.ok(!names.some((n) => /Danke/.test(n)), 'Textzeilen zählen nicht');
  const oel = open.find((e) => e.key === saleKey('Olivenöl nativ extra 500 ml'));
  assert.equal(oel.count, 3); // RE-1, RE-2, GS-1 (gleicher Schlüssel)
  assert.equal(open.find((e) => /Versand/.test(e.name)).suggestion.type, 'ignore');
  assert.equal(open.find((e) => /Rabatt/.test(e.name)).suggestion.type, 'ignore');

  const r = applyAllNames(d, '2026-01-01');
  assert.equal(openNames(d, '2026-01-01').length, 0);
  assert.equal(r.ignored, 2);
  // 500 ml (+ andere Schreibweise) = ein Artikel, 250 ml und Honig eigene Artikel
  assert.equal(r.created, 3, JSON.stringify(d.ownArticles.map((a) => a.title)));
  const st = stock(d, '2026-01-01');
  const o500 = st.find((a) => /500/.test(a.title) && /liven/i.test(a.title));
  assert.equal(o500.qty, -(10 + 5 + 2) + 1);
  assert.equal(o500.unitName, 'Flasche');
  assert.equal(st.find((a) => /250/.test(a.title)).qty, -4);
  assert.equal(st.find((a) => /honig/i.test(a.title)).qty, -3);
  assert.match(o500.articleNumber, /^A-\d{4}$/);
});

test('Zusammenführen, Löschen, Wareneingang mit neuem Artikel', () => {
  const d = data();
  mapName(d, { name: 'Olivenöl nativ extra 500 ml', target: 'new', title: 'Olivenöl 500 ml', unitName: 'Flasche' });
  mapName(d, { name: 'Oliven-Öl Nativ Extra 500 ml', target: 'new', title: 'Olivenöl 500 ml (alt)' });
  const [a, b] = d.ownArticles;
  d.settings.mins[b.id] = 5;
  assert.throws(() => deleteArticle(d, { id: b.id }), /zusammenführen/);
  mergeArticles(d, { from: b.id, to: a.id });
  assert.equal(d.ownArticles.length, 1);
  assert.equal(d.settings.mins[a.id], 5);
  assert.equal(stock(d, '2026-01-01').find((x) => x.id === a.id).qty, -(10 + 5 + 2) + 1);

  // Lieferantenposition direkt als neuen Artikel anlegen
  const { receipt } = book(d, { supplier: 'Imkerei', invoiceNumber: 'E-1', date: '2026-02-10', kind: 'invoice', lines: [{ name: 'Waldhonig 500g', quantity: 2, factor: 12, articleId: 'new', newTitle: 'Waldhonig 500 g', newUnit: 'Glas', state: 'none', remember: true }] });
  const w = d.articles.find((x) => x.title === 'Waldhonig 500 g');
  assert.ok(w && w.unitName === 'Glas');
  assert.equal(receipt.lines[0].articleId, w.id);
  assert.equal(d.maps[0].articleId, w.id);
  assert.equal(stock(d, '2026-01-01').find((x) => x.id === w.id).qty, 24);
});

test('Eindeutige Nummern: ASIN/Art.-Nr. schlägt Bezeichnung, auch bei anderem Namen', async () => {
  const { updateArticle, createArticle, lineCodes, prepareReview } = await import('../src/bestand.js');
  const d = data();
  d.sales.r4 = { id: 'r4', kind: 'invoice', voucherNumber: 'RE-4', date: '2026-03-01', status: 'paid', contactName: 'E', lineItems: [cu('Schneidebrett Bambus B0XYZ98765', 1), { id: null, type: 'custom', name: 'Brett', description: 'ASIN: B0XYZ98765', quantity: 2, unitName: 'Stück' }] };
  // Nummer im Namen wird beim Zuordnen automatisch gemerkt
  const e = openNames(d, '2026-01-01').find((x) => /Schneidebrett/.test(x.name));
  assert.deepEqual(e.codes, ['B0XYZ98765']);
  mapName(d, { key: e.key, name: e.name, target: 'new', title: 'Schneidebrett Bambus', codes: e.codes });
  const a = d.ownArticles.find((x) => x.title === 'Schneidebrett Bambus');
  assert.deepEqual(a.codes, ['B0XYZ98765']);
  // „Brett“ mit ASIN in der Beschreibung landet ohne Zuordnung beim selben Artikel
  assert.ok(!openNames(d, '2026-01-01').some((x) => x.name === 'Brett'));
  assert.equal(stock(d, '2026-01-01').find((x) => x.id === a.id).qty, -3);
  // Nummer doppelt vergeben geht nicht
  const b = createArticle(d, { title: 'Anderes', unitName: 'Stück' });
  assert.throws(() => updateArticle(d, { id: b.id, codes: 'b0xyz98765' }), /gehört schon/);
  updateArticle(d, { id: b.id, codes: 'ART-77, 4006381333931' });
  assert.deepEqual(d.ownArticles.find((x) => x.id === b.id).codes, ['ART77', '4006381333931']);
  // Lieferantenrechnung: Art.-Nr./EAN führen direkt zum Artikel
  const rv = prepareReview({ supplier: 'L', lines: [{ name: 'Irgendwas', artNo: 'art-77', gtin: '', asin: '', quantity: 1, factor: 0 }, { name: 'X', artNo: '', gtin: '4006381333931', quantity: 1, factor: 0 }] }, d.articles, []);
  assert.equal(rv.lines[0].articleId, b.id);
  assert.equal(rv.lines[0].state, 'code');
  assert.equal(rv.lines[1].articleId, b.id);
  // Größenangaben sind keine sicheren Nummern
  assert.deepEqual(lineCodes({ name: 'Olivenöl 500ml' }, { strict: true }), []);
});

test('Gleiche ASIN bei verschiedenen Bezeichnungen ergibt einen Artikel', () => {
  const d = data();
  d.sales.r5 = { id: 'r5', kind: 'invoice', voucherNumber: 'RE-5', date: '2026-03-02', status: 'paid', contactName: 'F', lineItems: [cu('Bambus Brett groß', 3), cu('Schneidebrett Bambus B0XYZ98765', 1), { id: null, type: 'custom', name: 'Küchenbrett', asin: 'B0XYZ98765', quantity: 1, unitName: 'Stück' }] };
  const open = openNames(d, '2026-01-01');
  const sb = open.find((e) => /Schneidebrett/.test(e.name));
  assert.equal(sb.suggestion.groupWith, 'Küchenbrett');
  applyAllNames(d, '2026-01-01');
  const withCode = d.ownArticles.filter((a) => (a.codes || []).includes('B0XYZ98765'));
  assert.equal(withCode.length, 1);
  assert.equal(stock(d, '2026-01-01').find((x) => x.id === withCode[0].id).qty, -2);
});

test('ASIN aus gebuchter Lieferantenrechnung kommt an den gebuchten eigenen Artikel', async () => {
  const { codesFromPurchases, createArticle, resetMappings } = await import('../src/bestand.js');
  const d = data();
  const a = createArticle(d, { title: 'Teekanne', unitName: 'Stück' });
  d.purchases.p = { id: 'p', status: 'gebucht', extract: { supplier: 'S', lines: [{ name: 'Tea Pot 1L', asin: 'b0teapot01', quantity: 2 }, { name: 'Tasse B0CUP00001 weiß', asin: '', quantity: 1 }] } };
  d.receipts.push({ id: 'r', sourceId: 'p', kind: 'invoice', lines: [{ articleId: a.id, qty: 2, text: '2 × Tea Pot 1L' }] });
  const r = codesFromPurchases(d);
  assert.deepEqual(r, { found: 2, added: 1, created: 1, known: 0 });
  assert.deepEqual(d.ownArticles.find((x) => x.id === a.id).codes, ['B0TEAPOT01']);
  assert.ok(d.ownArticles.some((x) => x.title === 'Tasse weiß' && x.codes.includes('B0CUP00001')));
  // Zurücksetzen storniert Buchungen und entfernt Artikel ohne Zählung
  d.purchases.p.status = 'gebucht';
  const rr = resetMappings(d);
  assert.equal(rr.receipts, 1);
  assert.equal(d.purchases.p.status, 'neu');
  assert.equal(d.ownArticles.length, 0);
});

test('Warnung bei Bestand unter 0 immer, Mindestbestand nur wenn eingeschaltet', async () => {
  const { notifyLow } = await import('../src/sync.js');
  const d = data();
  applyAllNames(d, '2026-01-01');
  const store = { data: d, save() {}, log() {} };
  const cfg = { startDatum: '2026-01-01', discordWebhookUrl: '' };
  const first = await notifyLow({ store, cfg });
  assert.ok(first.length > 0 && first.every((a) => a.qty < 0));
  assert.equal((await notifyLow({ store, cfg })).length, 0, 'nur einmal melden');
  const honey = d.ownArticles.find((a) => /honig/i.test(a.title));
  d.corrections.push({ id: 'c', articleId: honey.id, date: '2026-12-01', counted: 3, qty: 6 });
  d.settings.mins[honey.id] = 5;
  assert.equal((await notifyLow({ store, cfg })).length, 0, 'Mindestbestand aus');
  d.settings.useMins = true;
  assert.equal((await notifyLow({ store, cfg }))[0].id, honey.id);
});

test('Wareneingang buchen: ASIN/EAN landet beim neuen oder gewählten Artikel', async () => {
  const { book, createArticle } = await import('../src/bestand.js');
  const d = data();
  book(d, { supplier: 'S', kind: 'invoice', lines: [
    { name: 'Teekanne 1L', asin: 'B0TEEKAN01', gtin: '', quantity: 2, factor: 1, articleId: 'new', newTitle: 'Teekanne', state: 'none', remember: true },
    { name: 'Tasse', asin: '', gtin: '', quantity: 1, factor: 1, articleId: 'new', newTitle: 'Tasse', newCodes: 'B0TASSE001', state: 'none', remember: true },
  ] });
  assert.deepEqual(d.ownArticles.find((a) => a.title === 'Teekanne').codes, ['B0TEEKAN01']);
  assert.deepEqual(d.ownArticles.find((a) => a.title === 'Tasse').codes, ['B0TASSE001']);
  const k = createArticle(d, { title: 'Kanne', unitName: 'Stück' });
  book(d, { supplier: 'T', kind: 'invoice', lines: [{ name: 'Kanne XL', asin: 'B0KANNE001', quantity: 1, factor: 1, articleId: k.id, state: 'suggest', remember: true }] });
  assert.deepEqual(d.ownArticles.find((a) => a.id === k.id).codes, ['B0KANNE001']);
  assert.throws(() => createArticle(d, { title: 'X', codes: 'b0kanne001' }), /gehört schon/);
});

test('Amazon-Rechnung: ASIN als Art.-Nr. wird erkannt, Envío ist Versand, Unbekanntes wird neuer Artikel mit ASIN', async () => {
  const { prepareReview, book, isNoGoods } = await import('../src/bestand.js');
  const d = data();
  const ex = { supplier: 'Amazon', lines: [
    { name: 'Shark FlexBreeze HydroGo, ventilador portátil, Gris FA050EU', artNo: 'B0F29LXJFK', gtin: '', quantity: 2, unit: 'Stk', factor: 1 },
    { name: 'Envío', artNo: '', gtin: '', quantity: 1, unit: 'Stk', factor: 1 },
  ] };
  const rv = prepareReview(ex, d.articles, d.maps);
  assert.equal(rv.lines[0].asin, 'B0F29LXJFK');
  assert.equal(rv.lines[0].articleId, 'new');
  assert.equal(rv.lines[1].state, 'cost');
  assert.ok(isNoGoods('Envío'));
  book(d, { ...rv, supplier: 'Amazon', lines: rv.lines.map((l, i) => (i === 0 ? { ...l, newTitle: 'Shark Ventilator' } : l)) });
  assert.deepEqual(d.ownArticles.find((a) => a.title === 'Shark Ventilator').codes, ['B0F29LXJFK']);
  // nächste Rechnung: über ASIN erkannt
  const rv2 = prepareReview({ supplier: 'Amazon EU', lines: [{ name: 'anderer Name', artNo: 'B0F29LXJFK', quantity: 1, factor: 1 }] }, d.articles, d.maps);
  assert.equal(rv2.lines[0].state, 'code');
});

test('Name passt, ASIN nicht: neuer Artikel vorgeschlagen, Treffer als Hinweis', async () => {
  const { prepareReview, createArticle } = await import('../src/bestand.js');
  const d = data();
  const fan = createArticle(d, { title: 'Shark Ventilator grau', unitName: 'Stück', codes: 'B0F29LXJFK' });
  const rv = prepareReview({ supplier: 'A', lines: [{ name: 'Shark Ventilator grau', artNo: 'B0OTHER001', quantity: 1, factor: 1 }, { name: 'Shark Ventilator grau', artNo: '', quantity: 1, factor: 1 }] }, d.articles, []);
  assert.equal(rv.lines[0].articleId, 'new');
  assert.equal(rv.lines[0].nameMatch, fan.id);
  assert.equal(rv.lines[1].articleId, fan.id, 'ohne ASIN zählt der Name');
  d.sales.r9 = { id: 'r9', kind: 'invoice', voucherNumber: 'RE-9', date: '2026-03-03', status: 'paid', contactName: 'X', lineItems: [cu('Shark Ventilator grau B0OTHER001', 1)] };
  const e = openNames(d, '2026-01-01').find((x) => /Shark/.test(x.name));
  assert.equal(e.suggestion.type, 'new');
  assert.equal(e.suggestion.nameMatch, fan.id);
});

test('Gleicher Name, andere ASIN: eigener Artikel statt Zusammenlegen', async () => {
  const { createArticle } = await import('../src/bestand.js');
  const d = data();
  const fan = createArticle(d, { title: 'Shark Ventilator grau', unitName: 'Stück', codes: 'B0F29LXJFK' });
  mapName(d, { key: 'x', name: 'Shark Ventilator grau B0OTHER001', target: 'new', title: 'Shark Ventilator grau', codes: ['B0OTHER001'] });
  const neu = d.ownArticles.find((a) => (a.codes || []).includes('B0OTHER001'));
  assert.ok(neu && neu.id !== fan.id);
  assert.equal(neu.title, 'Shark Ventilator grau (B0OTHER001)');
});

test('Beliebig viele Nummern je Artikel, zu kurze werden gemeldet', async () => {
  const { createArticle, updateArticle } = await import('../src/bestand.js');
  const d = data();
  const a = createArticle(d, { title: 'Ventilator', unitName: 'Stück' });
  updateArticle(d, { id: a.id, codes: 'B0F29LXJFK, FA050EU\nFA-050-EU-GR, 4006381333931, X12' });
  assert.deepEqual(d.ownArticles.find((x) => x.id === a.id).codes, ['B0F29LXJFK', 'FA050EU', 'FA050EUGR', '4006381333931', 'X12']);
  assert.throws(() => updateArticle(d, { id: a.id, codes: 'B0F29LXJFK, 12' }), /Zu kurz.*12/);
});

test('Warenwert: Bestand × Ø Einkaufspreis netto, Preise nachtragen', async () => {
  const { book, createArticle, backfillCosts } = await import('../src/bestand.js');
  const d = data();
  const a = createArticle(d, { title: 'Kanne', unitName: 'Stück' });
  book(d, { supplier: 'S', kind: 'invoice', lines: [{ name: 'Kanne', quantity: 2, factor: 5, lineNet: 100, articleId: a.id, state: 'suggest' }] });
  book(d, { supplier: 'S', kind: 'invoice', lines: [{ name: 'Kanne', quantity: 10, factor: 1, lineNet: 120, articleId: a.id, state: 'suggest' }] });
  let st = stock(d, '2026-01-01').find((x) => x.id === a.id);
  assert.equal(st.qty, 20);
  assert.equal(st.avgCost, 11); // 220 € / 20 Stück
  assert.equal(st.value, 220);
  // alte Buchung ohne Preis, Preis kommt aus neu ausgelesener Rechnung
  d.purchases.p9 = { id: 'p9', status: 'gebucht', extract: { lines: [{ name: 'Kanne', quantity: 4, lineNet: 60 }] } };
  d.receipts.push({ id: 'r9', sourceId: 'p9', kind: 'invoice', lines: [{ articleId: a.id, qty: 4, text: '4 × Kanne' }] });
  assert.equal(backfillCosts(d), 1);
  st = stock(d, '2026-01-01').find((x) => x.id === a.id);
  assert.equal(st.avgCost, 11.6667); // 280 / 24
  assert.equal(st.value, 280);
});

test('Netto-EK von Hand hat Vorrang, leer = Durchschnitt aus Rechnungen', async () => {
  const { createArticle, updateArticle, book } = await import('../src/bestand.js');
  const d = data();
  const a = createArticle(d, { title: 'Becher', unitName: 'Stück', ek: '2,50' });
  d.corrections.push({ id: 'c1', articleId: a.id, date: '2026-12-01', counted: 4, qty: 4 });
  let st = stock(d, '2026-01-01').find((x) => x.id === a.id);
  assert.equal(st.avgCost, 2.5);
  assert.equal(st.costSource, 'hand');
  assert.equal(st.value, 10);
  updateArticle(d, { id: a.id, ek: '1.234,5' });
  assert.equal(d.ownArticles.find((x) => x.id === a.id).ek, 1234.5);
  assert.throws(() => updateArticle(d, { id: a.id, ek: 'abc' }), /kein gültiger/);
  book(d, { supplier: 'S', kind: 'invoice', lines: [{ name: 'Becher', quantity: 4, factor: 1, lineNet: 12, articleId: a.id, state: 'suggest' }] });
  st = stock(d, '2026-01-01').find((x) => x.id === a.id);
  assert.equal(st.avgCost, 1234.5, 'Preis von Hand hat Vorrang');
  assert.equal(st.rcCost, 3);
  updateArticle(d, { id: a.id, ek: '' });
  assert.equal(d.ownArticles.find((x) => x.id === a.id).ek, null);
  st = stock(d, '2026-01-01').find((x) => x.id === a.id);
  assert.equal(st.avgCost, 3);
  assert.equal(st.costSource, 'rechnungen');
});

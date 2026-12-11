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

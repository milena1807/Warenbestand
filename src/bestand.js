// Fachlogik: Bewegungen, Bestand, Zuordnung und Buchen eines Wareneingangs.
import crypto from 'node:crypto';

export const nz = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const newId = () => crypto.randomUUID();
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Ausgangsbelege: Entwürfe und stornierte Belege zählen nicht
export const SALE_COUNTS = (s) => !['draft', 'voided'].includes(s.status);

export const isCost = (n) => /fracht|transport|versand|porto|pfand|maut|pauschal|verpackungskosten|mindermengen/i.test(n || '');

export function guessFactor(name) {
  const n = String(name);
  const m =
    n.match(/(?:karton|kart\.?|ktn|ve|à|je|pack)\s*(\d{1,3})(?![\d,.]*\s*(?:g|kg|ml|l)\b)/i) ||
    n.match(/\b(\d{1,3})\s*(?:x|×)\s/i) ||
    n.match(/\b(\d{1,3})\s*(?:fl|stk|st|gl)\b/i);
  return m ? +m[1] : 1;
}

// Zuordnung: GTIN > Lieferant + Lieferanten-Artikelnr. > Lieferant + Bezeichnung
export function findMap(maps, supplier, l) {
  const s = nz(supplier);
  return (
    (l.gtin && maps.find((m) => m.gtin && m.gtin === l.gtin)) ||
    (l.artNo && maps.find((m) => nz(m.supplier) === s && m.artNo && nz(m.artNo) === nz(l.artNo))) ||
    maps.find((m) => nz(m.supplier) === s && nz(m.name) === nz(l.name)) ||
    null
  );
}

// Vorschlag für die Prüfmaske: bekannte Zuordnung, sonst GTIN des eigenen Artikels, sonst KI-Vorschlag
export function prepareReview(extract, articles, maps) {
  const byNo = new Map(articles.map((a) => [nz(a.articleNumber), a]));
  const kind = extract.docType === 'creditnote' ? 'price' : 'invoice';
  const lines = extract.lines.map((l) => {
    const m = findMap(maps, extract.supplier, l);
    if (m) return { ...l, articleId: m.articleId, factor: m.factor, state: 'auto', remember: false };
    if (isCost(l.name)) return { ...l, articleId: 'ignore', state: 'cost', remember: false };
    const g = l.gtin && articles.find((a) => a.gtin && a.gtin === l.gtin);
    const s = g || (l.suggestedArticleNumber && byNo.get(nz(l.suggestedArticleNumber)));
    return {
      ...l,
      articleId: s ? s.id : '',
      factor: Number(l.factor) > 0 ? Number(l.factor) : guessFactor(l.name),
      state: s ? 'suggest' : 'none',
      remember: true,
    };
  });
  return { supplier: extract.supplier, invoiceNumber: extract.invoiceNumber, date: extract.date, kind, lines };
}

export const allKnown = (review) => review.lines.every((l) => l.state === 'auto' || l.state === 'cost');

// Wareneingang / Rücksendung / Preiskorrektur buchen; lernt neue Zuordnungen
export function book(data, input, { auto = false } = {}) {
  const kind = ['invoice', 'return', 'price'].includes(input.kind) ? input.kind : 'invoice';
  const articleIds = new Set(data.articles.map((a) => a.id));
  const lines = [];
  let learned = 0;
  for (const l of input.lines || []) {
    if (!l.articleId) throw new Error('Jede Position braucht einen Artikel oder „ignorieren“.');
    const isIgnore = l.articleId === 'ignore';
    if (!isIgnore && !articleIds.has(l.articleId)) throw new Error(`Unbekannter Artikel bei „${l.name}“.`);
    const factor = Number(l.factor) > 0 ? Number(l.factor) : 1;
    const qty = (Number(l.quantity) || 0) * factor * (kind === 'return' ? -1 : 1);
    if (!isIgnore && qty && kind !== 'price') lines.push({ articleId: l.articleId, qty, text: `${l.quantity} × ${l.name}` });
    if (l.state !== 'auto' && l.state !== 'cost' && l.remember && l.name) {
      const old = findMap(data.maps, input.supplier, l);
      data.maps = data.maps.filter((m) => m !== old);
      data.maps.push({
        supplier: input.supplier,
        artNo: l.artNo || '',
        gtin: l.gtin || '',
        name: l.name,
        articleId: l.articleId,
        factor: isIgnore ? 1 : factor,
        createdAt: new Date().toISOString(),
      });
      learned++;
    }
  }
  const receipt = {
    id: newId(),
    sourceId: input.purchaseId || null,
    kind,
    date: /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') ? input.date : today(),
    supplier: String(input.supplier || 'Unbekannter Lieferant'),
    ref: String(input.invoiceNumber || 'ohne Nr.'),
    lines,
    auto,
    bookedAt: new Date().toISOString(),
  };
  data.receipts.push(receipt);
  if (input.purchaseId && data.purchases[input.purchaseId]) {
    const p = data.purchases[input.purchaseId];
    p.status = 'gebucht';
    p.receiptId = receipt.id;
  }
  return { receipt, learned };
}

export function cancelReceipt(data, id) {
  const r = data.receipts.find((x) => x.id === id);
  if (!r) throw new Error('Buchung nicht gefunden.');
  data.receipts = data.receipts.filter((x) => x.id !== id);
  if (r.sourceId && data.purchases[r.sourceId]) {
    data.purchases[r.sourceId].status = 'neu';
    delete data.purchases[r.sourceId].receiptId;
  }
  return r;
}

export function moves(data, startDatum) {
  const m = [];
  for (const s of Object.values(data.sales)) {
    if (!SALE_COUNTS(s) || s.date < startDatum) continue;
    const isCn = s.kind === 'creditnote';
    if (isCn && data.settings.cnMode[s.id] === 'price') continue;
    for (const l of s.lineItems || []) {
      if (l.type !== 'material' || !l.id) continue;
      m.push({
        date: s.date,
        articleId: l.id,
        qty: (isCn ? 1 : -1) * (Number(l.quantity) || 0),
        src: isCn ? 'Gutschrift' : 'Rechnung',
        ref: `${s.voucherNumber || ''} · ${s.contactName || ''}`,
      });
    }
  }
  for (const r of data.receipts)
    for (const l of r.lines)
      m.push({ date: r.date, articleId: l.articleId, qty: l.qty, src: r.kind === 'return' ? 'Rücksendung an Lieferant' : 'Wareneingang', ref: `${r.ref} · ${r.supplier}` });
  for (const c of data.corrections)
    m.push({ date: c.date, articleId: c.articleId, qty: c.qty, src: 'Zählung', ref: `gezählt ${c.counted}${c.note ? ' · ' + c.note : ''}` });
  return m.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

export function stock(data, startDatum) {
  const all = moves(data, startDatum);
  const by = new Map();
  for (const mv of all) {
    if (!by.has(mv.articleId)) by.set(mv.articleId, []);
    by.get(mv.articleId).push(mv);
  }
  return data.articles.map((a) => {
    const mv = by.get(a.id) || [];
    const qty = round(mv.reduce((s, x) => s + x.qty, 0));
    const min = Number(data.settings.mins[a.id]) || 0;
    return { ...a, qty, min, mv, low: min > 0 && qty <= min };
  });
}

const round = (n) => Math.round(n * 1000) / 1000;

export function addCorrection(data, startDatum, { articleId, counted, date, note }) {
  if (!data.articles.some((a) => a.id === articleId)) throw new Error('Artikel nicht gefunden.');
  const c = Number(counted);
  if (!Number.isFinite(c)) throw new Error('Bitte eine gezählte Menge eingeben.');
  const current = stock(data, startDatum).find((a) => a.id === articleId).qty;
  const entry = { id: newId(), articleId, counted: c, qty: round(c - current), date: /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : today(), note: String(note || '').slice(0, 200) };
  data.corrections.push(entry);
  return entry;
}

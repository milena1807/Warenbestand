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
    const s = g || (l.suggestedArticleNumber && byNo.get(nz(l.suggestedArticleNumber))) || bestArticle(articles, l.name, 0.6)?.article;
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
    if (l.articleId === 'new') {
      l.articleId = createArticle(data, { title: l.newTitle || l.name, unitName: l.newUnit || 'Stück' }).id;
      articleIds.add(l.articleId);
    }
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
      const articleId = saleArticle(data, l);
      if (!articleId || articleId === 'ignore') continue;
      m.push({
        date: s.date,
        articleId,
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

// ---------------------------------------------------------------------------
// Eigene Artikel aus Rechnungsbezeichnungen (Milena legt in Lexware keine Artikel an;
// ihre Rechnungspositionen sind Freitext). Bezeichnung -> eigener Artikel wird in
// data.saleMaps gespeichert; gleiche Bezeichnung = gleicher Schlüssel (nz).

const spaced = (s) => nz(s).replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
export const saleKey = (name) => spaced(name);
export const isNoGoods = (n) => /versand|porto|fracht|lieferung|liefergebuehr|rabatt|nachlass|skonto|gutschein|pfand|verpackung|anzahlung|gebuehr|zuschlag|trinkgeld|rundung/i.test(nz(n));

export function refreshArticles(data) {
  const own = (data.ownArticles || []).map((a) => ({ ...a, source: 'eigen' }));
  const lex = (data.lexArticles || []).map((a) => ({ ...a, source: 'lexware' }));
  data.articles = [...lex, ...own].sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
  return data.articles;
}

// Welcher Artikel gehört zu einer Rechnungsposition? undefined = noch nicht zugeordnet
export function saleArticle(data, l) {
  if (l.type === 'text') return 'ignore';
  if (l.type === 'material' && l.id) return l.id;
  if (l.type === 'service' && l.id) return 'ignore';
  const m = data.saleMaps?.[saleKey(l.name)];
  return m ? m.articleId : undefined;
}

const tokens = (s) => spaced(s).split(' ').filter((t) => t.length >= 2 || /\d/.test(t));
const isNum = (t) => /^\d+([.,]\d+)?$/.test(t);
// Ähnlichkeit 0..1; unterschiedliche Zahlen (500 g vs. 250 g) gelten als verschiedene Artikel
export function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.length || !B.length) return 0;
  const nA = A.filter(isNum).sort().join(' '), nB = B.filter(isNum).sort().join(' ');
  if (nA !== nB) return 0;
  const wA = A.filter((t) => !isNum(t)), wB = B.filter((t) => !isNum(t));
  if (!wA.length || !wB.length) return nA && nA === nB && !wA.length && !wB.length ? 1 : 0;
  const same = (x, y) => x === y || (x.length >= 4 && y.length >= 4 && x.slice(0, 5) === y.slice(0, 5));
  const hits = wA.filter((x) => wB.some((y) => same(x, y))).length;
  return hits / Math.max(wA.length, wB.length);
}

export function bestArticle(articles, name, threshold = 0.6) {
  let best = null, score = 0;
  for (const a of articles) {
    const s = similarity(name, a.title);
    if (s > score) (best = a), (score = s);
  }
  return score >= threshold ? { article: best, score } : null;
}

export function openNames(data, startDatum) {
  const by = new Map();
  for (const s of Object.values(data.sales)) {
    if (!SALE_COUNTS(s) || s.date < startDatum) continue;
    for (const l of s.lineItems || []) {
      if (saleArticle(data, l) !== undefined || !l.name) continue;
      const key = saleKey(l.name);
      if (!key) continue;
      const e = by.get(key) || { key, name: l.name, count: 0, qty: 0, unitName: l.unitName || '', lastDate: '', examples: [] };
      e.count++;
      e.qty += Number(l.quantity) || 0;
      if (s.date > e.lastDate) e.lastDate = s.date;
      if (e.examples.length < 3) e.examples.push(s.voucherNumber);
      by.set(key, e);
    }
  }
  const list = [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
  const pendingNew = [];
  for (const e of list) {
    const b = bestArticle(data.articles, e.name);
    if (isNoGoods(e.name)) e.suggestion = { type: 'ignore' };
    else if (b) e.suggestion = { type: 'existing', articleId: b.article.id, score: Math.round(b.score * 100) };
    else {
      // ähnliche neue Bezeichnung weiter oben: gleicher neuer Artikel
      const g = pendingNew.find((p) => similarity(p.name, e.name) >= 0.75);
      e.suggestion = g ? { type: 'new', title: g.suggestion.title, groupWith: g.name } : { type: 'new', title: e.name };
      if (!g) pendingNew.push(e);
    }
  }
  return list;
}

export function createArticle(data, { title, unitName }) {
  title = String(title || '').trim();
  if (!title) throw new Error('Bitte eine Bezeichnung für den Artikel eingeben.');
  data.ownArticles = data.ownArticles || [];
  const n = data.ownArticles.reduce((m, a) => Math.max(m, Number(String(a.articleNumber).replace(/\D/g, '')) || 0), 0) + 1;
  const a = { id: 'eigen-' + newId(), articleNumber: 'A-' + String(n).padStart(4, '0'), title, unitName: String(unitName || 'Stück').trim() || 'Stück', gtin: '', createdAt: new Date().toISOString() };
  data.ownArticles.push(a);
  refreshArticles(data);
  return a;
}

// target: 'ignore' | Artikel-ID | 'new' (mit title/unitName)
export function mapName(data, { key, name, target, title, unitName }) {
  key = saleKey(key || name);
  if (!key) throw new Error('Bezeichnung fehlt.');
  let articleId = target;
  if (target === 'new') {
    const t = String(title || name || '').trim();
    const same = (data.ownArticles || []).find((a) => nz(a.title) === nz(t));
    articleId = same ? same.id : createArticle(data, { title: t, unitName }).id;
  }
  else if (target !== 'ignore' && !data.articles.some((a) => a.id === target)) throw new Error('Artikel nicht gefunden.');
  data.saleMaps = data.saleMaps || {};
  data.saleMaps[key] = { name: name || key, articleId, at: new Date().toISOString() };
  return data.saleMaps[key];
}

// Alle offenen Bezeichnungen nach Vorschlag übernehmen. Ähnliche Bezeichnungen landen beim selben neuen Artikel.
export function applyAllNames(data, startDatum, { threshold = 0.75 } = {}) {
  const res = { created: 0, mapped: 0, ignored: 0 };
  for (const e of openNames(data, startDatum)) {
    if (isNoGoods(e.name)) {
      mapName(data, { key: e.key, name: e.name, target: 'ignore' });
      res.ignored++;
      continue;
    }
    const b = bestArticle(data.articles, e.name, threshold);
    if (b) {
      mapName(data, { key: e.key, name: e.name, target: b.article.id });
      res.mapped++;
    } else {
      mapName(data, { key: e.key, name: e.name, target: 'new', title: e.name, unitName: e.unitName });
      res.created++;
    }
  }
  return res;
}

export function updateArticle(data, { id, title, unitName }) {
  const a = (data.ownArticles || []).find((x) => x.id === id);
  if (!a) throw new Error('Nur eigene Artikel können hier geändert werden.');
  if (title !== undefined) {
    if (!String(title).trim()) throw new Error('Die Bezeichnung darf nicht leer sein.');
    a.title = String(title).trim();
  }
  if (unitName !== undefined) a.unitName = String(unitName).trim() || 'Stück';
  refreshArticles(data);
  return a;
}

// Artikel "from" in Artikel "to" aufgehen lassen (alle Bezüge umhängen, "from" löschen)
export function mergeArticles(data, { from, to }) {
  if (from === to) throw new Error('Bitte zwei verschiedene Artikel wählen.');
  if (!(data.ownArticles || []).some((a) => a.id === from)) throw new Error('Nur eigene Artikel können zusammengeführt werden.');
  if (!data.articles.some((a) => a.id === to)) throw new Error('Ziel-Artikel nicht gefunden.');
  for (const m of Object.values(data.saleMaps || {})) if (m.articleId === from) m.articleId = to;
  for (const m of data.maps) if (m.articleId === from) m.articleId = to;
  for (const r of data.receipts) for (const l of r.lines) if (l.articleId === from) l.articleId = to;
  for (const c of data.corrections) if (c.articleId === from) c.articleId = to;
  const mins = data.settings.mins;
  if (mins[from] && !mins[to]) mins[to] = mins[from];
  delete mins[from];
  data.ownArticles = data.ownArticles.filter((a) => a.id !== from);
  refreshArticles(data);
}

export function deleteArticle(data, { id }) {
  if (!(data.ownArticles || []).some((a) => a.id === id)) throw new Error('Nur eigene Artikel können gelöscht werden.');
  const used =
    Object.values(data.saleMaps || {}).some((m) => m.articleId === id) ||
    data.maps.some((m) => m.articleId === id) ||
    data.receipts.some((r) => r.lines.some((l) => l.articleId === id)) ||
    data.corrections.some((c) => c.articleId === id);
  if (used) throw new Error('Der Artikel wird noch verwendet. Bitte stattdessen mit einem anderen Artikel zusammenführen.');
  data.ownArticles = data.ownArticles.filter((a) => a.id !== id);
  delete data.settings.mins[id];
  refreshArticles(data);
}

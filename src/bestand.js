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

export const isCost = (n) => /fracht|transport|versand|porto|pfand|maut|pauschal|verpackungskosten|mindermengen|env[ií]o|shipping|delivery|livraison|frais de port|spedizione|spese di|verzendkosten/i.test(n || '');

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
  const idx = codeIndex({ articles });
  const kind = extract.docType === 'creditnote' ? 'price' : 'invoice';
  const lines = extract.lines.map((l0) => {
    // ASIN steht bei Amazon-Rechnungen oft als Artikelnummer
    const asinIn = (v) => (String(v || '').toUpperCase().match(/\bB0[A-Z0-9]{8}\b/) || [])[0];
    const l = { ...l0, asin: normCode(l0.asin) || asinIn(l0.artNo) || asinIn(l0.name) || '' };
    const m = findMap(maps, extract.supplier, l);
    if (m) return { ...l, articleId: m.articleId, factor: m.factor, state: 'auto', remember: false };
    const byCode = codeMatch(idx, { asin: l.asin, gtin: l.gtin, artNo: l.artNo, name: l.name });
    if (byCode) return { ...l, articleId: byCode, factor: Number(l.factor) > 0 ? Number(l.factor) : guessFactor(l.name), state: 'code', remember: true };
    if (isCost(l.name)) return { ...l, articleId: 'ignore', state: 'cost', remember: false };
    const g = l.gtin && articles.find((a) => a.gtin && a.gtin === l.gtin);
    let s = g || (l.suggestedArticleNumber && byNo.get(nz(l.suggestedArticleNumber))) || bestArticle(articles, String(l.name || '').replace(ASIN_RE, ' '), 0.6)?.article;
    // Name passt, aber der Artikel hat eine andere ASIN: eher ein anderes Produkt -> neuer Artikel, Treffer nur als Hinweis
    let nameMatch = null;
    if (s && l.asin && (s.codes || []).some((c) => /^B0[A-Z0-9]{8}$/.test(c)) && !(s.codes || []).includes(l.asin)) {
      nameMatch = s.id;
      s = null;
    }
    return {
      nameMatch,
      ...l,
      articleId: s ? s.id : 'new',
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
    // ASIN/EAN der Lieferantenposition (oder von Hand eingetragen) am Artikel speichern
    const lineCodesNew = l.articleId === 'new' && l.newCodes !== undefined ? parseCodes(l.newCodes) : parseCodes([l.asin, l.gtin].filter(Boolean));
    if (l.articleId === 'new') {
      const idx0 = codeIndex(data);
      l.articleId = createArticle(data, { title: l.newTitle || l.name, unitName: l.newUnit || 'Stück', codes: lineCodesNew.filter((c) => !idx0.has(c)) }).id;
      articleIds.add(l.articleId);
    } else if (lineCodesNew.length && kind !== 'price') {
      const own = (data.ownArticles || []).find((a) => a.id === l.articleId);
      const idx0 = codeIndex(data);
      const free = lineCodesNew.filter((c) => !idx0.has(c));
      if (own && free.length) {
        own.codes = parseCodes([...(own.codes || []), ...free]);
        refreshArticles(data);
      }
    }
    const isIgnore = l.articleId === 'ignore';
    if (!isIgnore && !articleIds.has(l.articleId)) throw new Error(`Unbekannter Artikel bei „${l.name}“.`);
    const factor = Number(l.factor) > 0 ? Number(l.factor) : 1;
    const qty = (Number(l.quantity) || 0) * factor * (kind === 'return' ? -1 : 1);
    const cost = Number(l.lineNet) > 0 ? Math.round(Number(l.lineNet) * 100 * (kind === 'return' ? -1 : 1)) / 100 : null;
    if (!isIgnore && qty && kind !== 'price') lines.push({ articleId: l.articleId, qty, text: `${l.quantity} × ${l.name}`, ...(cost !== null && { cost }) });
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
  const idx = codeIndex(data);
  const dups = saleDuplicates(data);
  for (const s of Object.values(data.sales)) {
    if (!SALE_COUNTS(s) || s.date < startDatum || dups.has(s.id)) continue;
    const isCn = s.kind === 'creditnote';
    if (isCn && data.settings.cnMode[s.id] === 'price') continue;
    for (const l of s.lineItems || []) {
      const articleId = saleArticle(data, l, idx);
      if (!articleId || articleId === 'ignore') continue;
      m.push({
        date: s.date,
        articleId,
        qty: (isCn ? 1 : -1) * (Number(l.quantity) || 0),
        src: isCn ? 'Gutschrift' : 'Rechnung',
        ref: `${s.voucherNumber || ''} · ${s.contactName || ''}${s.source === 'pdf' ? ' (alte Rechnung)' : ''}`,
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
  const costs = new Map();
  for (const r of data.receipts) {
    if (r.kind !== 'invoice') continue;
    for (const l of r.lines) {
      if (!(l.cost > 0) || !(l.qty > 0)) continue;
      const c = costs.get(l.articleId) || { cost: 0, qty: 0 };
      c.cost += l.cost;
      c.qty += l.qty;
      costs.set(l.articleId, c);
    }
  }
  const by = new Map();
  for (const mv of all) {
    if (!by.has(mv.articleId)) by.set(mv.articleId, []);
    by.get(mv.articleId).push(mv);
  }
  return data.articles.map((a) => {
    const mv = by.get(a.id) || [];
    const qty = round(mv.reduce((s, x) => s + x.qty, 0));
    const min = Number(data.settings.mins[a.id]) || 0;
    // Einkaufspreis: Durchschnitt (netto) aller gebuchten Wareneingänge mit Preis
    const c = costs.get(a.id);
    // Netto-EK von Hand hat Vorrang; sonst Durchschnitt aus gebuchten Rechnungen
    const fromRc = c && c.qty > 0 ? Math.round((c.cost / c.qty) * 10000) / 10000 : null;
    const avgCost = a.ek != null ? a.ek : fromRc;
    const costSource = a.ek != null ? 'hand' : fromRc != null ? 'rechnungen' : null;
    const value = avgCost !== null ? Math.round(Math.max(qty, 0) * avgCost * 100) / 100 : null;
    return { ...a, qty, min, mv, low: min > 0 && qty <= min, avgCost, costSource, rcCost: fromRc, value };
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
export const isNoGoods = (n) => /versand|porto|fracht|lieferung|liefergebuehr|env.?i?o\b|shipping|livraison|spedizione|verzend|rabatt|descuento|discount|nachlass|skonto|gutschein|pfand|verpackung|anzahlung|gebuehr|zuschlag|trinkgeld|rundung/i.test(nz(n));

export function refreshArticles(data) {
  const own = (data.ownArticles || []).map((a) => ({ ...a, source: 'eigen' }));
  const lex = (data.lexArticles || []).map((a) => ({ ...a, source: 'lexware' }));
  data.articles = [...lex, ...own].sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
  return data.articles;
}

// ---- Eindeutige Nummern: ASIN, EAN/GTIN, Artikel- oder Produktnummer
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Nummern: beliebig viele je Artikel; reine Ziffern ab 4 Stellen, sonst ab 3 Zeichen (kürzere würden z. B. „Karton 12“ treffen)
const codeOk = (c) => c.length >= 3 && !/^\d{1,3}$/.test(c);
export const ASIN_RE = /\bB0[A-Z0-9]{8}\b/g;

export function codeIndex(data) {
  const idx = new Map();
  for (const a of data.articles) {
    for (const c of [...(a.codes || []), a.gtin, a.source === 'lexware' ? a.articleNumber : null]) {
      const n = normCode(c);
      if (codeOk(n) && !idx.has(n)) idx.set(n, a.id);
    }
  }
  return idx;
}

// Nummern, die in einer Position stecken: eigene Felder und Wörter aus Bezeichnung/Beschreibung
// strict: nur sichere Nummern (eigene Felder, ASIN, EAN) – zum Anzeigen und automatisch Merken
export function lineCodes(l, { strict = false } = {}) {
  const out = new Set();
  for (const c of [l.asin, l.gtin, l.artNo]) {
    const n = normCode(c);
    if (codeOk(n)) out.add(n);
  }
  const text = `${l.name || ''} ${l.description || ''}`.toUpperCase();
  for (const m of text.match(ASIN_RE) || []) out.add(m);
  for (const m of text.match(/\b\d{8}(\d{4,6})?\b/g) || []) if ([8, 12, 13, 14].includes(m.length)) out.add(m);
  if (strict) return [...out];
  for (const t of text.split(/[\s,;:()\[\]/|]+/)) {
    const n = normCode(t);
    if (codeOk(n) && /\d/.test(n)) out.add(n);
  }
  return [...out];
}

export function codeMatch(idx, l) {
  if (!idx.size) return null;
  for (const c of lineCodes(l)) if (idx.has(c)) return idx.get(c);
  return null;
}

// Welcher Artikel gehört zu einer Rechnungsposition? undefined = noch nicht zugeordnet
// Reihenfolge: Lexware-Artikel > eindeutige Nummer (ASIN/EAN/Art.-Nr.) > gemerkte Bezeichnung
export function saleArticle(data, l, idx = codeIndex(data)) {
  if (l.type === 'text') return 'ignore';
  if (l.type === 'material' && l.id) return l.id;
  if (l.type === 'service' && l.id) return 'ignore';
  const byCode = codeMatch(idx, l);
  if (byCode) return byCode;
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
  const idx = codeIndex(data);
  const dups = saleDuplicates(data);
  for (const s of Object.values(data.sales)) {
    if (!SALE_COUNTS(s) || s.date < startDatum || dups.has(s.id)) continue;
    for (const l of s.lineItems || []) {
      if (saleArticle(data, l, idx) !== undefined || !l.name) continue;
      const key = saleKey(l.name);
      if (!key) continue;
      const e = by.get(key) || { key, name: l.name, count: 0, qty: 0, unitName: l.unitName || '', lastDate: '', examples: [], codes: [] };
      for (const c of lineCodes(l, { strict: true })) if (!e.codes.includes(c) && e.codes.length < 5) e.codes.push(c);
      e.count++;
      e.qty += Number(l.quantity) || 0;
      if (s.date > e.lastDate) e.lastDate = s.date;
      if (e.examples.length < 3) e.examples.push(s.voucherNumber);
      by.set(key, e);
    }
  }
  const list = [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
  const pendingNew = [];
  const cleanTitle = (n) => n.replace(ASIN_RE, '').replace(/\s+/g, ' ').replace(/[\s,;:–-]+$/, '').trim() || n;
  for (const e of list) {
    const b = bestArticle(data.articles, cleanTitle(e.name));
    const byCode = e.codes.map((c) => idx.get(c)).find(Boolean);
    const asins = e.codes.filter((c) => /^B0[A-Z0-9]{8}$/.test(c));
    const otherAsin = b && asins.length && (b.article.codes || []).some((c) => /^B0[A-Z0-9]{8}$/.test(c)) && !asins.some((c) => (b.article.codes || []).includes(c));
    if (byCode) e.suggestion = { type: 'existing', articleId: byCode, score: 'gleiche Nummer' };
    else if (isNoGoods(e.name)) e.suggestion = { type: 'ignore' };
    else if (b && !otherAsin) e.suggestion = { type: 'existing', articleId: b.article.id, score: Math.round(b.score * 100) };
    else {
      // ähnliche neue Bezeichnung weiter oben: gleicher neuer Artikel
      const g = pendingNew.find((p) => p.codes.some((c) => e.codes.includes(c))) || pendingNew.find((p) => similarity(p.name, e.name) >= 0.75);
      e.suggestion = g ? { type: 'new', title: g.suggestion.title, groupWith: g.name } : { type: 'new', title: cleanTitle(e.name) };
      if (otherAsin) e.suggestion.nameMatch = b.article.id;
      if (!g) pendingNew.push(e);
    }
  }
  return list;
}

export const parseCodes = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map(normCode).filter(codeOk))];

// Netto-EK von Hand: Zahl ≥ 0 (Komma erlaubt), leer = keiner
export function parseEk(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  if (!(n >= 0)) throw new Error(`„${v}“ ist kein gültiger Einkaufspreis.`);
  return Math.round(n * 10000) / 10000;
}

export function createArticle(data, { title, unitName, codes, ek }) {
  title = String(title || '').trim();
  if (!title) throw new Error('Bitte eine Bezeichnung für den Artikel eingeben.');
  data.ownArticles = data.ownArticles || [];
  const n = data.ownArticles.reduce((m, a) => Math.max(m, Number(String(a.articleNumber).replace(/\D/g, '')) || 0), 0) + 1;
  const list = parseCodes(codes);
  const idx = codeIndex(data);
  for (const c of list) if (idx.has(c)) throw new Error(`Die Nummer ${c} gehört schon zu „${data.articles.find((x) => x.id === idx.get(c))?.title}“.`);
  const a = { id: 'eigen-' + newId(), articleNumber: 'A-' + String(n).padStart(4, '0'), title, unitName: String(unitName || 'Stück').trim() || 'Stück', gtin: '', codes: list, ek: parseEk(ek), createdAt: new Date().toISOString() };
  data.ownArticles.push(a);
  refreshArticles(data);
  return a;
}

// target: 'ignore' | Artikel-ID | 'new' (mit title/unitName)
export function mapName(data, { key, name, target, title, unitName, codes, ek }) {
  key = saleKey(key || name);
  if (!key) throw new Error('Bezeichnung fehlt.');
  let articleId = target;
  if (target === 'new') {
    const t = String(title || name || '').trim();
    const myAsins = parseCodes(codes).filter((c) => /^B0[A-Z0-9]{8}$/.test(c));
    const clash = (a) => myAsins.length && (a.codes || []).some((c) => /^B0[A-Z0-9]{8}$/.test(c)) && !myAsins.some((c) => a.codes.includes(c));
    const same = (data.ownArticles || []).find((a) => nz(a.title) === nz(t) && !clash(a));
    const taken = (data.ownArticles || []).some((a) => nz(a.title) === nz(t));
    articleId = same ? same.id : createArticle(data, { title: taken && myAsins.length ? `${t} (${myAsins[0]})` : t, unitName, ek }).id;
  }
  else if (target !== 'ignore' && !data.articles.some((a) => a.id === target)) throw new Error('Artikel nicht gefunden.');
  data.saleMaps = data.saleMaps || {};
  data.saleMaps[key] = { name: name || key, articleId, at: new Date().toISOString() };
  // Eindeutige Nummern der Bezeichnung (ASIN, EAN, Art.-Nr. aus PDF) am Artikel merken, sofern frei
  const own = (data.ownArticles || []).find((a) => a.id === articleId);
  const found = parseCodes([...(codes || []), ...lineCodes({ name }, { strict: true })]);
  if (own && found.length) {
    const idx = codeIndex(data);
    const free = found.filter((c) => !idx.has(c) || idx.get(c) === own.id);
    if (free.length) {
      own.codes = parseCodes([...(own.codes || []), ...free]);
      refreshArticles(data);
    }
  }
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
    const idx = codeIndex(data);
    const byCode = e.codes.map((c) => idx.get(c)).find(Boolean);
    if (byCode) {
      mapName(data, { key: e.key, name: e.name, target: byCode, codes: e.codes });
      res.mapped++;
      continue;
    }
    const b = e.suggestion.nameMatch ? null : bestArticle(data.articles, String(e.name).replace(ASIN_RE, ' '), threshold);
    if (b) {
      mapName(data, { key: e.key, name: e.name, target: b.article.id, codes: e.codes });
      res.mapped++;
    } else {
      mapName(data, { key: e.key, name: e.name, target: 'new', title: e.suggestion.title || e.name, unitName: e.unitName, codes: e.codes });
      res.created++;
    }
  }
  return res;
}

export function updateArticle(data, { id, title, unitName, codes, ek }) {
  const a = (data.ownArticles || []).find((x) => x.id === id);
  if (!a) throw new Error('Nur eigene Artikel können hier geändert werden.');
  if (title !== undefined) {
    if (!String(title).trim()) throw new Error('Die Bezeichnung darf nicht leer sein.');
    a.title = String(title).trim();
  }
  if (unitName !== undefined) a.unitName = String(unitName).trim() || 'Stück';
  if (ek !== undefined) a.ek = parseEk(ek);
  if (codes !== undefined) {
    const raw = (Array.isArray(codes) ? codes : String(codes || '').split(/[,;\n]+/)).map((x) => String(x).trim()).filter(Boolean);
    const bad = raw.filter((x) => !codeOk(normCode(x)));
    if (bad.length) throw new Error(`Zu kurz für eine eindeutige Nummer: ${bad.join(', ')} (mindestens 3 Zeichen, reine Zahlen mindestens 4 Stellen).`);
    const list = parseCodes(raw);
    for (const c of list) {
      const other = data.articles.find((x) => x.id !== id && ((x.codes || []).includes(c) || normCode(x.gtin) === c));
      if (other) throw new Error(`Die Nummer ${c} gehört schon zu „${other.title}“.`);
    }
    a.codes = list;
  }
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
  const src = data.ownArticles.find((a) => a.id === from);
  const dst = data.ownArticles.find((a) => a.id === to);
  if (dst && src?.codes?.length) dst.codes = parseCodes([...(dst.codes || []), ...src.codes]);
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

// ---- Alte Ausgangsrechnungen (vor Lexware), aus PDF ausgelesen
export function previewSale(data, ex) {
  const idx = codeIndex(data);
  const dup = Object.values(data.sales).find((s) => ex.invoiceNumber && nz(s.voucherNumber) === nz(ex.invoiceNumber));
  return {
    ...ex,
    duplicate: dup ? `${dup.voucherNumber} vom ${dup.date}${dup.source === 'pdf' ? ' (schon hochgeladen)' : ' (aus Lexware)'}` : null,
    lines: ex.lines.map((l) => {
      const a = saleArticle(data, { ...l, type: 'custom' }, idx);
      return { ...l, articleId: a ?? null, by: a === undefined ? null : codeMatch(idx, l) ? 'Nummer' : 'Bezeichnung' };
    }),
  };
}

export const saleLines = (lines) => (lines || []).filter((l) => l.name).map((l) => ({ id: null, type: 'custom', name: String(l.name), quantity: Number(l.quantity) || 0, unitName: String(l.unit || ''), artNo: String(l.artNo || ''), gtin: String(l.gtin || ''), asin: String(l.asin || '') }));

export function addManualSale(data, ex) {
  if (!ex || !Array.isArray(ex.lines) || !ex.lines.length) throw new Error('Keine Positionen.');
  const id = 'pdf-' + newId();
  data.sales[id] = {
    id,
    source: 'pdf',
    kind: ex.docType === 'creditnote' ? 'creditnote' : 'invoice',
    voucherNumber: String(ex.invoiceNumber || 'ohne Nr.'),
    date: /^\d{4}-\d{2}-\d{2}$/.test(ex.date || '') ? ex.date : today(),
    status: 'paid',
    contactName: String(ex.customer || ''),
    addedAt: new Date().toISOString(),
    lineItems: saleLines(ex.lines),
  };
  return data.sales[id];
}

export function deleteManualSale(data, { id }) {
  const s = data.sales[id];
  if (!s || s.source !== 'pdf') throw new Error('Nur hochgeladene alte Rechnungen können gelöscht werden.');
  delete data.sales[id];
  delete data.settings.cnMode[id];
}

// ---- Neu anfangen: alle Zuordnungen löschen
// Alle gebuchten Wareneingänge werden storniert (Belege wieder „zu prüfen“). Zählungen bleiben;
// Artikel ohne Zählung werden entfernt.
export function resetMappings(data) {
  const res = { saleMaps: Object.keys(data.saleMaps || {}).length, maps: data.maps.length, receipts: data.receipts.length, articles: 0 };
  for (const r of [...data.receipts]) cancelReceipt(data, r.id);
  data.saleMaps = {};
  data.maps = [];
  const used = new Set([...data.receipts.flatMap((r) => r.lines.map((l) => l.articleId)), ...data.corrections.map((c) => c.articleId)]);
  const before = (data.ownArticles || []).length;
  data.ownArticles = (data.ownArticles || []).filter((a) => used.has(a.id));
  res.articles = before - data.ownArticles.length;
  for (const id of Object.keys(data.settings.mins || {})) if (!used.has(id) && !(data.lexArticles || []).some((a) => a.id === id)) delete data.settings.mins[id];
  refreshArticles(data);
  return res;
}

// ASINs (und EAN) aus ausgelesenen Wareneingangsrechnungen als eindeutige Nummern an Artikel hängen.
// Gebuchte Belege: Artikel aus der Buchung. Sonst: neuer eigener Artikel mit der ASIN.
export function codesFromPurchases(data) {
  const res = { found: 0, added: 0, created: 0, known: 0 };
  const seen = new Set();
  for (const p of Object.values(data.purchases)) {
    if (!p.extract || p.status === 'keineWare' || p.status === 'verworfen') continue;
    const rc = p.status === 'gebucht' ? data.receipts.find((r) => r.sourceId === p.id) : null;
    for (const l of p.extract.lines || []) {
      const asin = normCode(l.asin);
      const m = asin.match(/^B0[A-Z0-9]{8}$/) ? asin : (String(l.name || '').toUpperCase().match(ASIN_RE) || [])[0];
      if (!m || seen.has(m)) continue;
      seen.add(m);
      res.found++;
      const idx = codeIndex(data);
      if (idx.has(m)) { res.known++; continue; }
      const booked = rc && rc.lines.find((x) => x.text && x.text.endsWith(`× ${l.name}`));
      const own = booked && (data.ownArticles || []).find((a) => a.id === booked.articleId);
      if (own) {
        own.codes = parseCodes([...(own.codes || []), m]);
        refreshArticles(data);
        res.added++;
      } else if (!booked || booked.articleId === undefined) {
        const t = String(l.name || '').replace(ASIN_RE, '').replace(/\s+/g, ' ').replace(/[\s,;:–-]+$/, '').trim() || m;
        createArticle(data, { title: t, unitName: 'Stück', codes: [m] });
        res.created++;
      }
    }
  }
  return res;
}

// ---- Doppelte Rechnungen
const numKey = (v) => nz(v).replace(/\s+/g, '');
const SALE_RANK = (s) => (s.source === 'pdf' ? 2 : s.source === 'lexbeleg' ? 1 : 0);

// Ausgangsrechnungen mit gleicher Nummer und Art: nur eine zählt (Lexware-Rechnung > Lexware-Beleg > PDF).
// Ergebnis: Map id -> id der Rechnung, die zählt.
export function saleDuplicates(data) {
  const notDup = data.settings?.notDup || {};
  const groups = new Map();
  for (const s of Object.values(data.sales)) {
    if (!SALE_COUNTS(s) || s.status === 'fehler' || s.noGoods || notDup[s.id]) continue;
    const k = numKey(s.voucherNumber);
    if (!k || k === 'ohnenr') continue;
    const key = `${s.kind}|${k}`;
    (groups.get(key) || groups.set(key, []).get(key)).push(s);
  }
  const out = new Map();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => SALE_RANK(a) - SALE_RANK(b) || String(a.addedAt || a.date).localeCompare(String(b.addedAt || b.date)) || a.id.localeCompare(b.id));
    for (const s of g.slice(1)) out.set(s.id, g[0].id);
  }
  return out;
}

const purNo = (p) => numKey(p.extract?.invoiceNumber || p.voucherNumber);
const purSup = (p) => nz(p.extract?.supplier || p.contactName).split(' ')[0] || '';
const samePurchase = (a, b) => purNo(a) && purNo(a) === purNo(b) && (a.date === b.date || (purSup(a) && purSup(a) === purSup(b)));

// Eingangsrechnungen: gleicher Beleg zweimal in Lexware. Ergebnis: Map id -> id des Belegs, der bleibt.
export function purchaseDuplicates(data) {
  const live = Object.values(data.purchases).filter((p) => !['verworfen', 'keineWare', 'doppelt'].includes(p.status) && !p.notDup && purNo(p));
  live.sort((a, b) => (a.status === 'gebucht' ? 0 : 1) - (b.status === 'gebucht' ? 0 : 1) || String(a.fetchedAt).localeCompare(String(b.fetchedAt)) || a.id.localeCompare(b.id));
  const out = new Map();
  const keep = [];
  for (const p of live) {
    const k = keep.find((q) => samePurchase(q, p));
    if (k) out.set(p.id, k.id);
    else keep.push(p);
  }
  return out;
}

// Offene doppelte Eingangsbelege als „doppelt“ ablegen (zählen nicht, erscheinen nicht im Eingangskorb).
// Doppelt gebuchte werden nur gemeldet, nicht automatisch storniert.
export function markDuplicates(data) {
  const res = { purchases: 0, bookedTwice: [], sales: saleDuplicates(data).size };
  for (const [id, keepId] of purchaseDuplicates(data)) {
    const p = data.purchases[id];
    if (p.status === 'gebucht') res.bookedTwice.push(id);
    else {
      p.status = 'doppelt';
      p.dupOf = keepId;
      res.purchases++;
    }
  }
  return res;
}

// Preise für schon gebuchte Wareneingänge nachtragen (aus der neu ausgelesenen Rechnung)
export function backfillCosts(data) {
  let n = 0;
  for (const r of data.receipts) {
    const p = r.sourceId && data.purchases[r.sourceId];
    if (!p?.extract) continue;
    for (const l of r.lines) {
      if (l.cost !== undefined) continue;
      const src = p.extract.lines.find((x) => l.text === `${x.quantity} × ${x.name}`) || p.extract.lines.find((x) => l.text && l.text.endsWith(`× ${x.name}`));
      if (src && src.lineNet > 0) {
        l.cost = Math.round(src.lineNet * 100 * (r.kind === 'return' ? -1 : 1)) / 100;
        n++;
      }
    }
  }
  return n;
}

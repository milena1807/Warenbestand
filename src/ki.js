// KI-Auslesung einer Lieferantenrechnung (PDF oder Bild) mit der Claude API.
import Anthropic from '@anthropic-ai/sdk';

const LINE = {
  type: 'object',
  additionalProperties: false,
  required: ['artNo', 'gtin', 'asin', 'name', 'quantity', 'unit', 'factor', 'lineNet', 'suggestedArticleNumber'],
  properties: {
    artNo: { type: 'string', description: 'Artikelnummer des Lieferanten, "" wenn keine' },
    asin: { type: 'string', description: 'Amazon-ASIN (z. B. B0ABC12345), "" wenn keine' },
    gtin: { type: 'string', description: 'EAN/GTIN, "" wenn keine' },
    name: { type: 'string' },
    quantity: { type: 'number', description: 'berechnete Menge in der Einheit der Rechnung' },
    unit: { type: 'string' },
    factor: { type: 'number', description: 'Verkaufseinheiten je berechneter Einheit, z. B. Karton 12 -> 12, sonst 1' },
    lineNet: { type: 'number', description: 'Netto-Gesamtpreis der Position in EUR nach Positionsrabatt, ohne MwSt.; 0 wenn nicht erkennbar' },
    suggestedArticleNumber: { type: 'string', description: 'passende eigene Artikelnummer oder ""' },
  },
};

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['docType', 'supplier', 'invoiceNumber', 'date', 'lines'],
  properties: {
    docType: { type: 'string', enum: ['invoice', 'creditnote', 'keineWare'] },
    supplier: { type: 'string' },
    invoiceNumber: { type: 'string' },
    date: { type: 'string', description: 'YYYY-MM-DD' },
    lines: { type: 'array', items: LINE },
  },
};

const articleList = (articles) =>
  articles.map((a) => `${a.articleNumber}: ${a.title} (${a.unitName || ''})${a.codes?.length ? ' [Nummern: ' + a.codes.join(', ') + ']' : ''}`).join('\n') || '(noch keine)';

export function buildPrompt(articles) {
  return `Du liest einen Eingangsbeleg eines deutschen Händlers aus (Lieferantenrechnung oder Lieferanten-Gutschrift). Antworte nur mit dem JSON nach dem vorgegebenen Schema.

Regeln:
- docType: "invoice" für eine Rechnung über Handelsware, "creditnote" für eine Gutschrift oder Rechnungskorrektur des Lieferanten, "keineWare" wenn der Beleg keine Handelsware betrifft (z. B. Miete, Strom, Telefon, Software, Versicherung, Werbung, Tanken, Bewirtung, Büromaterial). Bei "keineWare" ist lines leer.
- lines: nur echte Rechnungspositionen, keine Summen-, Rabatt-Summen- oder Steuerzeilen. Fracht, Versand, Porto, Pfand und Pauschalen als eigene Position aufnehmen.
- Der Beleg kann mehrere Seiten oder mehrere Dateien haben. Lies ALLE Seiten vollständig: Positionen stehen oft auch auf Seite 2 und später (nach „Übertrag“). Keine Position auslassen, keine doppelt aufnehmen.
- artNo: Artikel- oder Produktnummer des Lieferanten, sonst "". gtin: EAN/GTIN nur Ziffern, sonst "". asin: Amazon-ASIN, sonst "".
- quantity: berechnete Menge in der Einheit der Rechnung (bei Gutschriften positiv).
- factor: wie viele Verkaufseinheiten (Stück, Flasche, Glas, Packung) in einer berechneten Einheit stecken, z. B. "Karton 12" -> 12, "6 x 0,75 l" -> 6, sonst 1.
- lineNet: Gesamtpreis der Position netto (ohne MwSt.) in Euro, nach Rabatt auf die Position. Stehen nur Bruttopreise da, rechne mit dem Steuersatz der Position auf netto um. Andere Währung: in Euro umrechnen, wenn ein Kurs oder Euro-Betrag auf dem Beleg steht, sonst 0.
- suggestedArticleNumber: die passende Artikelnummer aus der Liste der eigenen Artikel, nur wenn sie sicher passt, sonst "". Bei Fracht/Versand immer "".
- date: Rechnungsdatum als YYYY-MM-DD.

Eigene Artikel (Artikelnummer: Bezeichnung (Einheit)):
${articleList(articles)}`;
}

export function normalize(d, fallbackDate) {
  const lines = Array.isArray(d?.lines) ? d.lines : [];
  return {
    docType: ['invoice', 'creditnote', 'keineWare'].includes(d?.docType) ? d.docType : 'invoice',
    supplier: String(d?.supplier || '').trim() || 'Unbekannter Lieferant',
    invoiceNumber: String(d?.invoiceNumber || '').trim(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(d?.date || '') ? d.date : fallbackDate,
    lines: lines.map((l) => ({
      artNo: String(l.artNo || '').trim(),
      asin: String(l.asin || '').trim().toUpperCase(),
      gtin: String(l.gtin || '').replace(/\D/g, ''),
      name: String(l.name || '').trim(),
      quantity: Number(l.quantity) || 0,
      unit: String(l.unit || ''),
      factor: Number(l.factor) > 0 ? Number(l.factor) : 1,
      lineNet: Number(l.lineNet) > 0 ? Math.round(Number(l.lineNet) * 100) / 100 : 0,
      suggestedArticleNumber: String(l.suggestedArticleNumber || '').trim(),
    })),
  };
}

export class Ki {
  constructor({ apiKey, model = 'claude-opus-5-5', baseURL }) {
    if (!apiKey) throw new Error('Kein Claude-API-Schlüssel eingetragen (konfiguration.json).');
    this.model = model;
    this.client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}) });
  }

  // files: [{ buffer, contentType }] – alle Dateien/Seiten eines Belegs in einer Anfrage
  async #ask(files, prompt, schema) {
    const blocks = files.map(({ buffer, contentType }) => fileBlock(buffer, contentType));
    return this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content: [...blocks, { type: 'text', text: prompt }] }],
    });
  }

  async extract({ buffer, contentType, files, articles, fallbackDate }) {
    const res = await this.#ask(files || [{ buffer, contentType }], buildPrompt(articles), SCHEMA);
    return { ...normalize(parseAnswer(res), fallbackDate), usage: usage(res) };
  }

  // Eigene, alte Ausgangsrechnung (nicht aus Lexware) auslesen
  async extractSale({ files, articles, fallbackDate }) {
    const res = await this.#ask(files, buildSalePrompt(articles), SALE_SCHEMA);
    return { ...normalizeSale(parseAnswer(res), fallbackDate), usage: usage(res) };
  }
}

function fileBlock(buffer, contentType) {
  const ct = (contentType || '').split(';')[0].trim().toLowerCase();
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(ct)) return { type: 'image', source: { type: 'base64', media_type: ct, data: buffer.toString('base64') } };
  if (ct === 'application/pdf' || buffer.subarray(0, 5).toString() === '%PDF-') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } };
  throw new Error(`Dateiformat ${ct || 'unbekannt'} kann nicht ausgelesen werden (nur PDF oder Bild).`);
}

const usage = (res) => ({ input: res.usage?.input_tokens || 0, output: res.usage?.output_tokens || 0 });

function parseAnswer(res) {
  if (res.stop_reason === 'refusal') throw new Error('Die KI hat die Auslesung abgelehnt.');
  if (res.stop_reason === 'max_tokens') throw new Error('Beleg zu lang für eine Auslesung.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Antwort der KI war kein gültiges JSON.');
  }
}

// ---- Alte Ausgangsrechnungen
export const SALE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['docType', 'customer', 'invoiceNumber', 'date', 'lines'],
  properties: {
    docType: { type: 'string', enum: ['invoice', 'creditnote', 'keineWare'] },
    customer: { type: 'string' },
    invoiceNumber: { type: 'string' },
    date: { type: 'string', description: 'YYYY-MM-DD' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['artNo', 'gtin', 'asin', 'name', 'quantity', 'unit'],
        properties: { artNo: { type: 'string' }, gtin: { type: 'string' }, asin: { type: 'string' }, name: { type: 'string' }, quantity: { type: 'number' }, unit: { type: 'string' } },
      },
    },
  },
};

export function buildSalePrompt(articles) {
  return `Du liest eine Ausgangsrechnung (oder Gutschrift) eines deutschen Händlers an seinen Kunden aus. Antworte nur mit dem JSON nach dem vorgegebenen Schema.

Regeln:
- Lies ALLE Seiten vollständig; Positionen stehen oft auch auf Seite 2 und später. Keine Position auslassen, keine doppelt.
- docType: "creditnote" bei Gutschrift/Rechnungskorrektur/Storno, "keineWare" wenn der Beleg keinen Warenverkauf enthält (z. B. Auszahlung, Zinsen, Erstattung, reine Dienstleistung), sonst "invoice". Bei "keineWare" ist lines leer.
- customer: Name des Kunden (Rechnungsempfänger). invoiceNumber: Rechnungsnummer. date: Rechnungsdatum YYYY-MM-DD.
- lines: nur echte Positionen, keine Summen- oder Steuerzeilen. Versand, Rabatt usw. als eigene Position aufnehmen.
- name: Positionsbezeichnung genau wie auf der Rechnung. quantity: Menge (bei Gutschriften positiv). unit: Einheit.
- artNo: Artikel- oder Produktnummer, sonst "". gtin: EAN nur Ziffern, sonst "". asin: Amazon-ASIN, sonst "".

Bekannte eigene Artikel (zur Orientierung bei Nummern):
${articleList(articles)}`;
}

export function normalizeSale(d, fallbackDate) {
  return {
    docType: ['creditnote', 'keineWare'].includes(d?.docType) ? d.docType : 'invoice',
    customer: String(d?.customer || '').trim(),
    invoiceNumber: String(d?.invoiceNumber || '').trim(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(d?.date || '') ? d.date : fallbackDate,
    lines: (Array.isArray(d?.lines) ? d.lines : []).map((l) => ({
      artNo: String(l.artNo || '').trim(),
      gtin: String(l.gtin || '').replace(/\D/g, ''),
      asin: String(l.asin || '').trim().toUpperCase(),
      name: String(l.name || '').trim(),
      quantity: Number(l.quantity) || 0,
      unit: String(l.unit || ''),
    })).filter((l) => l.name),
  };
}

// KI-Auslesung einer Lieferantenrechnung (PDF oder Bild) mit der Claude API.
import Anthropic from '@anthropic-ai/sdk';

const LINE = {
  type: 'object',
  additionalProperties: false,
  required: ['artNo', 'gtin', 'name', 'quantity', 'unit', 'factor', 'suggestedArticleNumber'],
  properties: {
    artNo: { type: 'string', description: 'Artikelnummer des Lieferanten, "" wenn keine' },
    gtin: { type: 'string', description: 'EAN/GTIN, "" wenn keine' },
    name: { type: 'string' },
    quantity: { type: 'number', description: 'berechnete Menge in der Einheit der Rechnung' },
    unit: { type: 'string' },
    factor: { type: 'number', description: 'Verkaufseinheiten je berechneter Einheit, z. B. Karton 12 -> 12, sonst 1' },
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

export function buildPrompt(articles) {
  return `Du liest einen Eingangsbeleg eines deutschen Händlers aus (Lieferantenrechnung oder Lieferanten-Gutschrift). Antworte nur mit dem JSON nach dem vorgegebenen Schema.

Regeln:
- docType: "invoice" für eine Rechnung über Handelsware, "creditnote" für eine Gutschrift oder Rechnungskorrektur des Lieferanten, "keineWare" wenn der Beleg keine Handelsware betrifft (z. B. Miete, Strom, Telefon, Software, Versicherung, Werbung, Tanken, Bewirtung, Büromaterial). Bei "keineWare" ist lines leer.
- lines: nur echte Rechnungspositionen, keine Summen-, Rabatt-Summen- oder Steuerzeilen. Fracht, Versand, Porto, Pfand und Pauschalen als eigene Position aufnehmen.
- artNo: Artikelnummer des Lieferanten, sonst "". gtin: EAN/GTIN nur Ziffern, sonst "".
- quantity: berechnete Menge in der Einheit der Rechnung (bei Gutschriften positiv).
- factor: wie viele Verkaufseinheiten (Stück, Flasche, Glas, Packung) in einer berechneten Einheit stecken, z. B. "Karton 12" -> 12, "6 x 0,75 l" -> 6, sonst 1.
- suggestedArticleNumber: die passende Artikelnummer aus der Liste der eigenen Artikel, nur wenn sie sicher passt, sonst "". Bei Fracht/Versand immer "".
- date: Rechnungsdatum als YYYY-MM-DD.

Eigene Artikel (Artikelnummer: Bezeichnung (Einheit)):
${articles.map((a) => `${a.articleNumber}: ${a.title} (${a.unitName || ''})`).join('\n') || '(noch keine)'}`;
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
      gtin: String(l.gtin || '').replace(/\D/g, ''),
      name: String(l.name || '').trim(),
      quantity: Number(l.quantity) || 0,
      unit: String(l.unit || ''),
      factor: Number(l.factor) > 0 ? Number(l.factor) : 1,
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

  async extract({ buffer, contentType, articles, fallbackDate }) {
    const ct = (contentType || '').split(';')[0].trim().toLowerCase();
    let fileBlock;
    if (ct.startsWith('image/') && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(ct)) {
      fileBlock = { type: 'image', source: { type: 'base64', media_type: ct, data: buffer.toString('base64') } };
    } else if (ct === 'application/pdf' || buffer.subarray(0, 5).toString() === '%PDF-') {
      fileBlock = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } };
    } else {
      throw new Error(`Dateiformat ${ct || 'unbekannt'} kann nicht ausgelesen werden (nur PDF oder Bild).`);
    }

    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [fileBlock, { type: 'text', text: buildPrompt(articles) }] }],
    });

    if (res.stop_reason === 'refusal') throw new Error('Die KI hat die Auslesung abgelehnt.');
    if (res.stop_reason === 'max_tokens') throw new Error('Beleg zu lang für eine Auslesung.');
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Antwort der KI war kein gültiges JSON.');
    }
    return { ...normalize(parsed, fallbackDate), usage: { input: res.usage?.input_tokens || 0, output: res.usage?.output_tokens || 0 } };
  }
}

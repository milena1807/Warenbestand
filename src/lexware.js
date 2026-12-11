// Zugriff auf die Lexware Office Public API (https://developers.lexware.io/docs/).
// Höchstens 2 Anfragen pro Sekunde; bei 429 wird mit wachsender Pause erneut versucht.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class LexwareError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export class Lexware {
  constructor({ apiKey, baseUrl = 'https://api.lexware.io', minIntervalMs = 550 }) {
    if (!apiKey) throw new LexwareError('Kein Lexware-API-Schlüssel eingetragen (konfiguration.json).');
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.minIntervalMs = minIntervalMs;
    this.next = 0;
    this.requests = 0;
  }

  async #throttle() {
    const now = Date.now();
    const wait = Math.max(0, this.next - now);
    this.next = Math.max(now, this.next) + this.minIntervalMs;
    if (wait) await sleep(wait);
  }

  async request(pathAndQuery, { accept = 'application/json', binary = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      await this.#throttle();
      this.requests++;
      let res;
      try {
        res = await fetch(this.baseUrl + pathAndQuery, {
          headers: { Authorization: `Bearer ${this.apiKey}`, Accept: accept },
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        if (attempt < 3) {
          await sleep(2000 * (attempt + 1));
          continue;
        }
        throw new LexwareError(`Lexware nicht erreichbar: ${e.message}`);
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 5) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
      }
      if (res.status === 401) throw new LexwareError('Lexware lehnt den API-Schlüssel ab (abgelaufen oder falsch eingetragen?).', 401);
      if (res.status === 403) throw new LexwareError('Lexware verweigert den Zugriff (403). Ist der Tarif XL aktiv und der Schlüssel gültig?', 403);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new LexwareError(`Lexware-Fehler ${res.status} bei ${pathAndQuery.split('?')[0]}: ${text.slice(0, 300)}`, res.status);
      }
      if (binary) return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || '' };
      return res.json();
    }
  }

  async #pages(basePath, params) {
    const out = [];
    for (let page = 0; page < 1000; page++) {
      const q = new URLSearchParams({ ...params, page: String(page) });
      const r = await this.request(`${basePath}?${q}`);
      out.push(...(r.content || []));
      if (r.last !== false && (r.last === true || page + 1 >= (r.totalPages ?? 1))) break;
    }
    return out;
  }

  // Artikel (nur Produkte werden im Lager geführt)
  articles() {
    return this.#pages('/v1/articles', { type: 'PRODUCT', size: '250' });
  }

  // Belegliste, z. B. voucherType "invoice,creditnote" oder "purchaseinvoice,purchasecreditnote"
  voucherlist(voucherType, voucherDateFrom) {
    return this.#pages('/v1/voucherlist', {
      voucherType,
      voucherStatus: 'any',
      voucherDateFrom,
      size: '250',
      sort: 'voucherDate,ASC',
    });
  }

  invoice(id) {
    return this.request(`/v1/invoices/${encodeURIComponent(id)}`);
  }
  creditNote(id) {
    return this.request(`/v1/credit-notes/${encodeURIComponent(id)}`);
  }
  voucher(id) {
    return this.request(`/v1/vouchers/${encodeURIComponent(id)}`);
  }
  file(id) {
    return this.request(`/v1/files/${encodeURIComponent(id)}`, { accept: '*/*', binary: true });
  }
}

// Speicherung in einer JSON-Datei (bei 5–30 Lieferantenrechnungen im Monat völlig ausreichend).
// Jede Änderung wird sicher geschrieben (erst Hilfsdatei, dann umbenennen),
// einmal täglich entsteht eine Sicherungskopie, die letzten 60 bleiben erhalten.
import fs from 'node:fs';
import path from 'node:path';

export const EMPTY = () => ({
  version: 1,
  articles: [], // zusammengeführt: lexArticles + ownArticles
  lexArticles: [],
  ownArticles: [],
  saleMaps: {}, // Rechnungsbezeichnung -> eigener Artikel
  sales: {}, // Ausgangsrechnungen und Gutschriften aus Lexware, nach ID
  purchases: {}, // Eingangsbelege aus Lexware, nach ID, mit KI-Auslesung
  receipts: [], // gebuchte Wareneingänge, Rücksendungen, Preiskorrekturen
  maps: [], // Zuordnung Lieferantenartikel -> eigener Artikel
  corrections: [], // Zählungen / Korrekturen
  settings: { autoBook: false, mins: {}, cnMode: {}, lowNotified: [] },
  lastFetch: null,
  lastAutoRun: null,
});

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'daten.json');
    this.backupDir = path.join(dir, 'sicherung');
    this.logFile = path.join(dir, 'protokoll.log');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.data = this.#read();
  }

  #read() {
    if (!fs.existsSync(this.file)) return EMPTY();
    const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const base = EMPTY();
    const out = { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) } };
    if (!d.lexArticles && Array.isArray(d.articles)) out.lexArticles = d.articles.filter((a) => a.source !== 'eigen');
    const own = (out.ownArticles || []).map((a) => ({ ...a, source: 'eigen' }));
    const lex = (out.lexArticles || []).map((a) => ({ ...a, source: 'lexware' }));
    out.articles = [...lex, ...own].sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
    return out;
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
    this.#backup();
  }

  #backup() {
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.backupDir, `daten-${day}.json`);
    if (fs.existsSync(target)) return;
    fs.copyFileSync(this.file, target);
    const old = fs.readdirSync(this.backupDir).filter((f) => /^daten-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - 60))) fs.unlinkSync(path.join(this.backupDir, f));
  }

  log(msg) {
    const line = `${new Date().toLocaleString('de-DE')}  ${msg}\n`;
    try {
      fs.appendFileSync(this.logFile, line);
    } catch {}
    if (process.env.NODE_ENV !== 'test') process.stdout.write(line);
  }
}

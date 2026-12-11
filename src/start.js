// Startpunkt für den Autostart. Absichtlich klein und ohne Abhängigkeiten:
// Ist nach einem Update die neue Version zweimal nicht hochgekommen, wird die alte wiederhergestellt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PENDING = path.join(ROOT, 'daten', 'update-pending.json');
const VERSION = path.join(ROOT, 'daten', 'version.json');
const ALT = path.join(ROOT, '.update', 'alt');
const log = (m) => {
  const line = `${new Date().toLocaleString('de-DE')}  ${m}\n`;
  try { fs.appendFileSync(path.join(ROOT, 'daten', 'protokoll.log'), line); } catch {}
  process.stdout.write(line);
};

function restore() {
  const m = JSON.parse(fs.readFileSync(path.join(ALT, 'manifest.json'), 'utf8'));
  for (const p of m.saved) fs.copyFileSync(path.join(ALT, p), path.join(ROOT, p));
  for (const p of m.added) fs.rmSync(path.join(ROOT, p), { force: true });
  fs.rmSync(ALT, { recursive: true, force: true });
  return m;
}

if (fs.existsSync(PENDING)) {
  try {
    const p = JSON.parse(fs.readFileSync(PENDING, 'utf8'));
    p.attempts = (p.attempts || 0) + 1;
    if (p.attempts > 2 && fs.existsSync(path.join(ALT, 'manifest.json'))) {
      const m = restore();
      fs.writeFileSync(VERSION, JSON.stringify({ sha: m.sha, badSha: p.sha, restoredAt: new Date().toISOString() }));
      fs.rmSync(PENDING, { force: true });
      log(`Update ${String(p.sha).slice(0, 7)} startete nicht – alte Version wiederhergestellt.`);
    } else fs.writeFileSync(PENDING, JSON.stringify(p));
  } catch (e) {
    log(`Prüfung nach Update fehlgeschlagen: ${e.message}`);
  }
}

const { main } = await import('./server.js');
await main();

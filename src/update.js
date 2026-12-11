// Automatische Updates aus der privaten GitHub-Ablage.
// Prüft, ob es auf dem Hauptzweig eine neue Version gibt, lädt sie (tar.gz), ersetzt nur Programmdateien
// (nie konfiguration.json, daten/ oder node_modules/), führt bei Bedarf npm install aus und
// beendet den Prozess, damit der Autostart (launchd / Windows-Aufgabe) die neue Version startet.
// Vor dem Ersetzen wird eine Kopie der alten Dateien angelegt; startet die neue Version nicht,
// stellt src/start.js die alte wieder her.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

const SKIP = (p) => p === 'konfiguration.json' || /^(daten|node_modules|\.update|\.git)(\/|$)/.test(p);

export function versionFile(root) {
  return path.join(root, 'daten', 'version.json');
}
export function readVersion(root) {
  try {
    return JSON.parse(fs.readFileSync(versionFile(root), 'utf8'));
  } catch {
    return null;
  }
}

async function gh(cfg, url, opts = {}) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${cfg.githubToken}`, Accept: opts.accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'warenbestand-updater' },
    signal: AbortSignal.timeout(opts.timeout || 20_000),
  });
  if (res.status === 401) throw new Error('GitHub lehnt den Leseschlüssel ab (abgelaufen oder falsch eingetragen?).');
  if (res.status === 404 || res.status === 403) throw new Error('GitHub: kein Zugriff auf die Ablage. Hat der Leseschlüssel Zugriff auf „warenbestand“ (Contents: Read)?');
  if (!res.ok) throw new Error(`GitHub-Fehler ${res.status}`);
  return res;
}

export async function latest(cfg) {
  const base = cfg.githubApiUrl || 'https://api.github.com';
  const r = await (await gh(cfg, `${base}/repos/${cfg.githubRepo}/commits/${encodeURIComponent(cfg.githubBranch || 'main')}`)).json();
  return { sha: r.sha, date: r.commit?.committer?.date || null, message: String(r.commit?.message || '').split('\n')[0] };
}

// Minimaler tar-Leser (ustar + pax), genügt für die Archive von GitHub (git archive)
export function untar(buf) {
  const files = [];
  let off = 0;
  let paxPath = null;
  const str = (b, s, l) => b.subarray(s, s + l).toString('utf8').replace(/\0.*$/s, '');
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const name = str(h, 0, 100);
    const size = parseInt(str(h, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    const mode = parseInt(str(h, 100, 8).trim() || '0', 8);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = data.toString('utf8').match(/\d+ path=([^\n]*)\n/);
      paxPath = m ? m[1] : null;
      continue;
    }
    if (type === 'g') continue;
    const full = paxPath || (prefix ? `${prefix}/${name}` : name);
    paxPath = null;
    if (type === '0' || type === '\0') files.push({ path: full, data: Buffer.from(data), mode });
  }
  return files;
}

export async function download(cfg, sha) {
  const base = cfg.githubApiUrl || 'https://api.github.com';
  const res = await gh(cfg, `${base}/repos/${cfg.githubRepo}/tarball/${sha}`, { accept: 'application/vnd.github+json', timeout: 120_000 });
  const tgz = Buffer.from(await res.arrayBuffer());
  const files = untar(zlib.gunzipSync(tgz));
  // oberster Ordner (z. B. milena1807-warenbestand-abc1234/) entfernen
  return files
    .map((f) => ({ ...f, path: f.path.split('/').slice(1).join('/') }))
    .filter((f) => f.path && !f.path.includes('..') && !path.isAbsolute(f.path) && !SKIP(f.path));
}

// Neue Dateien einspielen; alte vorher sichern. Gibt zurück, ob npm install nötig ist.
export function apply(root, files, sha) {
  const altDir = path.join(root, '.update', 'alt');
  fs.rmSync(altDir, { recursive: true, force: true });
  fs.mkdirSync(altDir, { recursive: true });
  const manifest = { sha: readVersion(root)?.sha || null, saved: [], added: [] };
  let deps = false;
  for (const f of files) {
    const target = path.join(root, f.path);
    const exists = fs.existsSync(target);
    if (exists && fs.readFileSync(target).equals(f.data)) continue; // unverändert (wichtig für laufende .cmd-Dateien)
    if (exists) {
      const b = path.join(altDir, f.path);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.copyFileSync(target, b);
      manifest.saved.push(f.path);
    } else manifest.added.push(f.path);
    if (f.path === 'package.json' || f.path === 'package-lock.json') deps = true;
  }
  fs.writeFileSync(path.join(altDir, 'manifest.json'), JSON.stringify(manifest));
  for (const f of files) {
    const target = path.join(root, f.path);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(f.data)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = target + '.neu';
    fs.writeFileSync(tmp, f.data, { mode: f.mode & 0o111 ? 0o755 : 0o644 });
    fs.renameSync(tmp, target);
  }
  return { deps, changed: manifest.saved.length + manifest.added.length };
}

export function rollback(root) {
  const altDir = path.join(root, '.update', 'alt');
  const mf = path.join(altDir, 'manifest.json');
  if (!fs.existsSync(mf)) return false;
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  for (const p of m.saved) fs.copyFileSync(path.join(altDir, p), path.join(root, p));
  for (const p of m.added) fs.rmSync(path.join(root, p), { force: true });
  fs.rmSync(altDir, { recursive: true, force: true });
  return m;
}

function npmInstall(root) {
  const dir = path.dirname(process.execPath);
  const win = process.platform === 'win32';
  const npm = path.join(dir, win ? 'npm.cmd' : 'npm');
  const r = spawnSync(fs.existsSync(npm) ? npm : 'npm', ['install', '--omit=dev', '--no-fund', '--no-audit'], { cwd: root, shell: win, encoding: 'utf8', timeout: 300_000, env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH || ''}` } });
  if (r.status !== 0) throw new Error(`npm install fehlgeschlagen: ${(r.stderr || r.error?.message || '').slice(-400)}`);
}

export class Updater {
  constructor({ cfg, root, log = () => {}, exit = () => process.exit(0), isBusy = () => false }) {
    this.cfg = cfg;
    this.root = root;
    this.log = log;
    this.exit = exit;
    this.isBusy = isBusy;
    this.state = { status: cfg.githubToken && cfg.autoUpdate !== false ? 'unbekannt' : 'aus', message: '', checkedAt: null, latest: null };
    this.running = false;
  }

  current() {
    return readVersion(this.root);
  }

  // Prüfen und, falls neu, einspielen. Höchstens alle 10 Minuten (außer force).
  async check({ force = false } = {}) {
    if (!this.cfg.githubToken || this.cfg.autoUpdate === false) {
      this.state = { status: 'aus', message: this.cfg.githubToken ? 'Automatische Updates ausgeschaltet.' : 'Kein GitHub-Leseschlüssel eingetragen.', checkedAt: null };
      return this.state;
    }
    if (this.running) return this.state;
    const last = this.state.checkedAt ? Date.parse(this.state.checkedAt) : 0;
    if (!force && Date.now() - last < 10 * 60_000 && this.state.status !== 'wartet') return this.state;
    this.running = true;
    try {
      const l = await latest(this.cfg);
      const cur = this.current();
      this.state = { status: 'aktuell', message: '', checkedAt: new Date().toISOString(), latest: l };
      if (cur?.sha === l.sha) return this.state;
      if (cur?.badSha === l.sha) {
        this.state = { ...this.state, status: 'fehler', message: 'Die neueste Version ließ sich nicht starten und wurde zurückgenommen. Warte auf eine korrigierte Version.' };
        return this.state;
      }
      if (this.isBusy()) {
        this.state = { ...this.state, status: 'wartet', message: 'Neue Version gefunden, wird nach dem laufenden Abruf eingespielt.' };
        return this.state;
      }
      this.log(`Update: neue Version ${l.sha.slice(0, 7)} („${l.message}“) wird geladen`);
      const files = await download(this.cfg, l.sha);
      if (!files.some((f) => f.path === 'src/server.js')) throw new Error('Heruntergeladenes Paket ist unvollständig.');
      let deps, changed;
      try {
        ({ deps, changed } = apply(this.root, files, l.sha));
        if (deps) npmInstall(this.root);
      } catch (e) {
        rollback(this.root);
        throw new Error(`Einspielen fehlgeschlagen, alte Version bleibt: ${e.message}`);
      }
      fs.mkdirSync(path.dirname(versionFile(this.root)), { recursive: true });
      fs.writeFileSync(versionFile(this.root), JSON.stringify({ sha: l.sha, date: l.date, message: l.message, installedAt: new Date().toISOString(), previous: cur?.sha || null }));
      if (!changed && !deps) {
        // Dateien waren schon auf diesem Stand (z. B. erste Prüfung nach der Installation)
        fs.rmSync(path.join(this.root, '.update', 'alt'), { recursive: true, force: true });
        this.state = { ...this.state, status: 'aktuell' };
        return this.state;
      }
      fs.writeFileSync(path.join(this.root, 'daten', 'update-pending.json'), JSON.stringify({ sha: l.sha, attempts: 0 }));
      this.state = { ...this.state, status: 'installiert', message: `Neue Version eingespielt (${changed} Dateien). Dienst startet neu …` };
      this.log(`Update eingespielt (${changed} Dateien${deps ? ', Bausteine neu geladen' : ''}), Neustart`);
      setTimeout(() => this.exit(), 1500);
      return this.state;
    } catch (e) {
      this.state = { status: 'fehler', message: e.message, checkedAt: new Date().toISOString() };
      this.log(`Update-Prüfung fehlgeschlagen: ${e.message}`);
      return this.state;
    } finally {
      this.running = false;
    }
  }
}

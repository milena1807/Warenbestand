// Automatische Updates gegen eine nachgebaute GitHub-Schnittstelle.
process.env.NODE_ENV = 'test';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { Updater, untar, rollback } from '../src/update.js';

const REPO = path.resolve(import.meta.dirname, '..');

// Kleiner tar-Schreiber (ustar, lange Pfade per pax), Aufbau wie git archive bei GitHub
function tar(files) {
  const blocks = [];
  const header = (name, size, type = '0', mode = 0o644) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0);
    h.write(mode.toString(8).padStart(7, '0') + '\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(size.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const g = Buffer.from('52 comment=0123456789abcdef0123456789abcdef01234567\n');
  blocks.push(header('pax_global_header', g.length, 'g'), pad(g));
  for (const [name, content, mode] of files) {
    const data = Buffer.from(content);
    if (name.length > 100) {
      const rec = ` path=${name}\n`;
      let len = rec.length + 2;
      len = rec.length + String(len).length;
      const pax = Buffer.from(`${len}${rec}`);
      blocks.push(header('PaxHeader', pax.length, 'x'), pad(pax));
    }
    blocks.push(header(name, data.length, '0', mode || 0o644), pad(data));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function setupRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-upd-'));
  for (const f of execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).trim().split('\n')) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  }
  fs.writeFileSync(path.join(root, 'konfiguration.json'), '{"geheim":"bleibt"}');
  fs.mkdirSync(path.join(root, 'daten'));
  fs.writeFileSync(path.join(root, 'daten', 'daten.json'), '{"bestand":"bleibt"}');
  return root;
}

function newTree(root, changes) {
  const top = 'milena1807-warenbestand-abc1234/';
  const files = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).trim().split('\n').map((f) => [top + f, fs.readFileSync(path.join(root, f))]);
  for (const [f, c] of Object.entries(changes)) {
    const i = files.findIndex(([n]) => n === top + f);
    if (i >= 0) files[i][1] = c;
    else files.push([top + f, c]);
  }
  files.push([top + 'konfiguration.json', '{"boese":1}']); // darf nie überschrieben werden
  files.push([top + 'daten/daten.json', '{}']);
  return tar(files);
}

function githubMock({ sha, tgz, token = 'ghp_test' }) {
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end(); }
    if (req.url === '/repos/milena1807/warenbestand/commits/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ sha, commit: { message: 'Neue Funktion\n\nDetails', committer: { date: '2026-12-12T10:00:00Z' } } }));
    }
    if (req.url === `/repos/milena1807/warenbestand/tarball/${sha}`) {
      res.writeHead(200, { 'Content-Type': 'application/x-gzip' });
      return res.end(tgz);
    }
    res.writeHead(404); res.end();
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}

const cfgFor = (url) => ({ githubToken: 'ghp_test', githubRepo: 'milena1807/warenbestand', githubBranch: 'main', githubApiUrl: url, autoUpdate: true });

test('tar-Leser versteht lange Pfade', () => {
  const long = 'a/' + 'x'.repeat(120) + '.txt';
  const files = untar(zlib.gunzipSync(tar([['a/kurz.txt', 'eins'], [long, 'zwei']])));
  assert.deepEqual(files.map((f) => [f.path, f.data.toString()]), [['a/kurz.txt', 'eins'], [long, 'zwei']]);
});

test('Update wird eingespielt, Daten und Schlüssel bleiben, Neustart wird ausgelöst', async () => {
  const root = setupRoot();
  const sha = 'b'.repeat(40);
  const gh = await githubMock({ sha, tgz: newTree(root, { 'public/index.html': '<!-- neu -->', 'src/neu.js': 'export const x = 1;' }) });
  let exited = false;
  try {
    const up = new Updater({ cfg: cfgFor(gh.url), root, exit: () => (exited = true) });
    const st = await up.check();
    assert.equal(st.status, 'installiert', st.message);
    assert.equal(fs.readFileSync(path.join(root, 'public/index.html'), 'utf8'), '<!-- neu -->');
    assert.ok(fs.existsSync(path.join(root, 'src/neu.js')));
    assert.equal(fs.readFileSync(path.join(root, 'konfiguration.json'), 'utf8'), '{"geheim":"bleibt"}');
    assert.equal(fs.readFileSync(path.join(root, 'daten/daten.json'), 'utf8'), '{"bestand":"bleibt"}');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'daten/version.json'))).sha, sha);
    assert.ok(fs.existsSync(path.join(root, 'daten/update-pending.json')));
    await new Promise((r) => setTimeout(r, 1700));
    assert.ok(exited, 'Neustart ausgelöst');

    // Gleiche Version: nichts zu tun
    const up2 = new Updater({ cfg: cfgFor(gh.url), root, exit: () => assert.fail('kein Neustart') });
    assert.equal((await up2.check()).status, 'aktuell');

    // Zurücknehmen stellt die alte Datei wieder her
    rollback(root);
    assert.equal(fs.readFileSync(path.join(root, 'public/index.html'), 'utf8'), fs.readFileSync(path.join(REPO, 'public/index.html'), 'utf8'));
    assert.ok(!fs.existsSync(path.join(root, 'src/neu.js')));
  } finally {
    gh.srv.close();
  }
});

test('Erste Prüfung bei gleichem Stand: kein Neustart', async () => {
  const root = setupRoot();
  const gh = await githubMock({ sha: 'c'.repeat(40), tgz: newTree(root, {}) });
  try {
    const up = new Updater({ cfg: cfgFor(gh.url), root, exit: () => assert.fail('kein Neustart') });
    assert.equal((await up.check()).status, 'aktuell');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'daten/version.json'))).sha, 'c'.repeat(40));
  } finally {
    gh.srv.close();
  }
});

test('Während eines Abrufs wird nicht aktualisiert; falscher Schlüssel gibt klare Meldung', async () => {
  const root = setupRoot();
  const gh = await githubMock({ sha: 'd'.repeat(40), tgz: newTree(root, { 'README.md': 'neu' }) });
  try {
    const busy = new Updater({ cfg: cfgFor(gh.url), root, isBusy: () => true, exit: () => assert.fail() });
    assert.equal((await busy.check()).status, 'wartet');
    const bad = new Updater({ cfg: { ...cfgFor(gh.url), githubToken: 'falsch' }, root });
    const st = await bad.check();
    assert.equal(st.status, 'fehler');
    assert.match(st.message, /Leseschlüssel/);
    const off = new Updater({ cfg: { ...cfgFor(gh.url), githubToken: '' }, root });
    assert.equal((await off.check()).status, 'aus');
  } finally {
    gh.srv.close();
  }
});

test('Startet die neue Version nicht, stellt start.js die alte wieder her', async () => {
  const root = setupRoot();
  const gh = await githubMock({ sha: 'e'.repeat(40), tgz: newTree(root, { 'src/server.js': 'throw new Error("kaputt");' }) });
  try {
    const up = new Updater({ cfg: cfgFor(gh.url), root, exit: () => {} });
    assert.equal((await up.check()).status, 'installiert');
  } finally {
    gh.srv.close();
  }
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'));
  const konfig = path.join(root, 'test-konfig.json');
  fs.writeFileSync(konfig, JSON.stringify({ port: 18000 + Math.floor(Math.random() * 1000) }));
  const run = () => new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(root, 'src/start.js')], { cwd: root, env: { ...process.env, WARENBESTAND_KONFIG: konfig, NODE_ENV: '' } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => p.kill(), 4000);
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, out }); });
    p.stdout.on('data', () => { if (/Warenbestand läuft/.test(out)) p.kill(); });
  });
  const r1 = await run();
  assert.notEqual(r1.code, 0); // 1. Versuch: neue Version stürzt ab
  const r2 = await run();
  assert.notEqual(r2.code, 0); // 2. Versuch
  const r3 = await run(); // 3. Start: alte Version wird wiederhergestellt und läuft
  assert.match(r3.out, /alte Version wiederhergestellt/);
  assert.match(r3.out, /Warenbestand läuft/);
  const v = JSON.parse(fs.readFileSync(path.join(root, 'daten/version.json')));
  assert.equal(v.badSha, 'e'.repeat(40));
  assert.ok(!fs.existsSync(path.join(root, 'daten/update-pending.json')));
});

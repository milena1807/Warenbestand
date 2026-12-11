// Schreibt konfiguration.json aus Werten, die das Mac-Installationsskript abgefragt hat.
// Aufruf: node scripts/konfig-schreiben.mjs <datei>  (Werte kommen über Umgebungsvariablen, nicht über die Kommandozeile)
import fs from 'node:fs';
const file = process.argv[2];
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch {}
const base = JSON.parse(fs.readFileSync(new URL('../konfiguration.beispiel.json', import.meta.url), 'utf8'));
cfg = { ...base, ...cfg };
const set = (k, env) => { const v = (process.env[env] || '').trim(); if (v) cfg[k] = v; };
set('lexwareApiKey', 'WB_LEXWARE');
set('anthropicApiKey', 'WB_CLAUDE');
set('discordWebhookUrl', 'WB_DISCORD');
set('githubToken', 'WB_GITHUB');
if (process.env.WB_DISCORD === '-') cfg.discordWebhookUrl = '';
fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
fs.chmodSync(file, 0o600);
const ok = (v) => v && !/^HIER-/.test(v);
console.log(`Lexware-Schlüssel: ${ok(cfg.lexwareApiKey) ? 'eingetragen' : 'FEHLT'}, Claude-Schlüssel: ${ok(cfg.anthropicApiKey) ? 'eingetragen' : 'FEHLT'}, Discord: ${cfg.discordWebhookUrl ? 'an' : 'aus'}, automatische Updates: ${ok(cfg.githubToken) ? 'an' : 'aus'}`);

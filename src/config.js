// Einstellungen laden. Geheime Schlüssel stehen nur in konfiguration.json auf dem Server
// (wird von Git ignoriert) oder in Umgebungsvariablen – nie im Code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULTS = {
  lexwareApiKey: '',
  anthropicApiKey: '',
  discordWebhookUrl: '',
  port: 8095,
  host: '127.0.0.1',
  abrufUhrzeit: '06:00',
  startDatum: '2026-01-01',
  kiModell: 'claude-opus-5-5',
  datenOrdner: path.join(ROOT, 'daten'),
  lexwareBaseUrl: 'https://api.lexware.io',
  anthropicBaseUrl: '',
  maxKiProAbruf: 400,
  githubToken: '',
  githubRepo: 'milena1807/warenbestand',
  githubBranch: 'main',
  autoUpdate: true,
};

const isPlaceholder = (v) => !v || /^HIER-/.test(String(v));

export function loadConfig(file = process.env.WARENBESTAND_KONFIG || path.join(ROOT, 'konfiguration.json')) {
  let fromFile = {};
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, ''); // Notepad speichert gern mit BOM
    try {
      fromFile = JSON.parse(raw);
    } catch (e) {
      throw new Error(`konfiguration.json ist kein gültiges JSON (${e.message}). Bitte Anführungszeichen und Kommas prüfen.`);
    }
  }
  const env = {
    lexwareApiKey: process.env.LEXWARE_API_KEY,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL,
    githubToken: process.env.WARENBESTAND_GITHUB_TOKEN,
  };
  const cfg = { ...DEFAULTS };
  for (const [k, v] of Object.entries(fromFile)) if (v !== undefined && v !== null) cfg[k] = v;
  for (const [k, v] of Object.entries(env)) if (v) cfg[k] = v;
  for (const k of ['lexwareApiKey', 'anthropicApiKey', 'discordWebhookUrl', 'githubToken']) {
    cfg[k] = String(cfg[k] || '').trim();
    if (isPlaceholder(cfg[k])) cfg[k] = '';
  }
  cfg.port = Number(cfg.port) || DEFAULTS.port;
  if (!/^\d{1,2}:\d{2}$/.test(cfg.abrufUhrzeit)) cfg.abrufUhrzeit = DEFAULTS.abrufUhrzeit;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.startDatum)) cfg.startDatum = DEFAULTS.startDatum;
  if (!path.isAbsolute(cfg.datenOrdner)) cfg.datenOrdner = path.join(ROOT, cfg.datenOrdner);
  return cfg;
}

// Nur ja/nein für die Oberfläche – die Schlüssel selbst verlassen den Server nie.
export function configStatus(cfg) {
  return {
    lexware: !!cfg.lexwareApiKey,
    ki: !!cfg.anthropicApiKey,
    discord: !!cfg.discordWebhookUrl,
    github: !!cfg.githubToken,
    autoUpdate: !!cfg.githubToken && cfg.autoUpdate !== false,
    abrufUhrzeit: cfg.abrufUhrzeit,
    startDatum: cfg.startDatum,
  };
}

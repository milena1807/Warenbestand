# Warenbestand aus Lexware Office

Kleiner Dienst, der den Warenbestand aus Lexware Office führt:

- **Abgang** aus Ausgangsrechnungen (`/v1/invoices`), **Rückware** aus Gutschriften (`/v1/credit-notes`), je Gutschrift umstellbar auf „nur Preiskorrektur“.
- **Eigene Artikel** aus den Freitext-Positionen der Rechnungen (keine Artikel in Lexware nötig): Bezeichnung → Artikel wird einmal bestätigt (Vorschläge für ähnliche Schreibweisen, Versand/Rabatt als „kein Lagerartikel“), Artikel umbenennen und zusammenführen. Lexware-Artikel (Typ `material`) werden zusätzlich unterstützt.
- **Zugang** aus Lieferantenrechnungen: Eingangsbelege (`/v1/voucherlist`, `/v1/vouchers`) haben in Lexware keine Positionen, deshalb holt der Dienst das PDF (`/v1/files/{id}`) und liest es mit der Claude-API aus. Neue Positionen werden einmal bestätigt und über eine Zuordnungstabelle (GTIN > Lieferant + Artikelnr. > Lieferant + Bezeichnung, mit Umrechnungsfaktor) künftig automatisch erkannt.
- Bestand ab `startDatum` (01.01.2026), Altbestand per **Zählung** korrigierbar, **Mindestbestand** je Artikel.
- Abruf täglich um `abrufUhrzeit` und per Knopf „Jetzt abrufen“. Meldungen per **Discord-Webhook**.
- Oberfläche nur lokal unter `http://localhost:8095`.
- **Automatische Updates** beim Öffnen der Oberfläche und täglich: neue Version aus dieser Ablage laden (GitHub-Leseschlüssel, nur Contents: Read), Programmdateien ersetzen (nie `konfiguration.json`, `daten/`), neu starten; startet sie nicht, stellt `src/start.js` die alte Version wieder her.

**Einrichtung:** auf dem Mac siehe [ANLEITUNG-MAC.md](ANLEITUNG-MAC.md), auf einem Windows-Server siehe [ANLEITUNG.md](ANLEITUNG.md).

## Aufbau

| Datei | Inhalt |
|---|---|
| `src/server.js` | Webserver, Routen, täglicher Abruf |
| `src/sync.js` | Abruf aus Lexware, Auslesen, automatisch buchen, Discord-Meldungen |
| `src/bestand.js` | Bewegungen, Bestand, Zuordnung, Buchen, Zählung |
| `src/lexware.js` | Lexware-API (max. 2 Anfragen/s, Wiederholung bei 429) |
| `src/ki.js` | Auslesung per Claude API (PDF als Dokument, JSON-Schema) |
| `src/update.js` | Automatische Updates aus GitHub |
| `src/start.js` | Startpunkt für den Autostart, Rücknahme eines fehlerhaften Updates |
| `src/store.js` | Speicherung in `daten/daten.json`, tägliche Sicherung |
| `public/index.html` | Oberfläche |
| `INSTALLIEREN-MAC.command` | Einrichtung auf dem Mac (launchd-Autostart, Schlüssel-Abfrage) |
| `scripts/installieren.ps1` | Einrichtung als Windows-Aufgabe beim Systemstart |

Geheimnisse stehen nur in `konfiguration.json` (von Git ignoriert) oder in den Umgebungsvariablen `LEXWARE_API_KEY`, `ANTHROPIC_API_KEY`, `DISCORD_WEBHOOK_URL`, `WARENBESTAND_GITHUB_TOKEN`.

## Entwicklung

```
npm install
npm test        # Gesamtablauf gegen nachgebaute Lexware- und Claude-Schnittstelle
npm start
```

Benötigt Node.js 22 oder neuer.

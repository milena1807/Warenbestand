# Anleitung: Warenbestand auf dem Windows-Server einrichten

Für den Mac gibt es eine eigene Anleitung: [ANLEITUNG-MAC.md](ANLEITUNG-MAC.md).

Diese Anleitung ist für den Windows-Server bei Strato. Du brauchst etwa 30 Minuten. Alles, was du tippen oder klicken musst, steht hier Schritt für Schritt.

**Wichtig:** Die Schlüssel (Lexware, Claude, Discord, GitHub) gehören **nur** in die Datei `konfiguration.json` auf dem Server. Nie in einen Chat, in eine E-Mail oder auf GitHub.

---

## Schritt 1: Schlüssel bereitlegen

Lege die Schlüssel zunächst nirgendwo ab. Du kopierst sie in Schritt 3 direkt in die Datei auf dem Server.

1. **Lexware-API-Schlüssel**: hast du schon. Falls nicht: in Lexware Office unter <https://app.lexware.de/addons/public-api> anlegen. Er gilt höchstens 24 Monate. Trag dir das Ablaufdatum in den Kalender ein.
2. **Claude-API-Schlüssel** (für das Auslesen der Lieferanten-PDFs):
   - <https://platform.claude.com> öffnen (Claude-Konsole für Entwickler) und ein Konto anlegen bzw. anmelden. Das ist ein eigenes Konto mit eigener Abrechnung, getrennt von deinem claude.ai-Abo.
   - Unter **Billing** ein Guthaben aufladen, z. B. 10 €. Siehe „Kosten“ unten.
   - Unter **API Keys** auf **Create Key** klicken, Namen „Warenbestand“ eingeben, Schlüssel kopieren. Er wird nur einmal angezeigt.
3. **Discord-Webhook** (optional, für Meldungen):
   - In Discord den Kanal wählen, in dem die Meldungen erscheinen sollen.
   - Zahnrad (Kanal bearbeiten) → **Integrationen** → **Webhooks** → **Neuer Webhook** → Name „Warenbestand“ → **Webhook-URL kopieren**.
4. **GitHub-Leseschlüssel** (für automatische Updates):
   - Auf <https://github.com> anmelden, oben rechts auf dein Profilbild → **Settings** → ganz unten links **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   - **Token name**: `Warenbestand Updates`. **Expiration**: die längste angebotene Laufzeit wählen. Das Ablaufdatum trägst du dir in den Kalender ein.
   - **Repository access**: **Only select repositories** → `warenbestand` auswählen.
   - **Permissions** → **Repository permissions** → **Contents**: **Read-only**. Sonst nichts ändern. „Metadata: Read-only“ setzt GitHub von selbst.
   - **Generate token** klicken und den Schlüssel kopieren. Er beginnt mit `github_pat_` und wird nur einmal angezeigt.
   - Der Schlüssel kann nur diese eine Ablage lesen, nichts ändern und nichts anderes sehen.

## Schritt 2: Programm auf den Server holen

1. Per Remotedesktop auf den Server verbinden.
2. Im Browser auf dem Server <https://github.com/milena1807/warenbestand> öffnen und mit deinem GitHub-Konto anmelden.
3. Grüner Knopf **Code** → **Download ZIP**.
4. Die ZIP-Datei mit Rechtsklick → **Alle extrahieren …** nach `C:\` entpacken.
5. Den entstandenen Ordner `C:\warenbestand-main` in `C:\Warenbestand` umbenennen.

Im Ordner `C:\Warenbestand` liegt jetzt unter anderem die Datei `INSTALLIEREN.cmd`.

## Schritt 3: Installieren

1. Doppelklick auf **`INSTALLIEREN.cmd`**. Windows fragt nach Administratorrechten: **Ja**.
2. Das Programm installiert bei Bedarf Node.js (die Laufzeitumgebung) und lädt die benötigten Bausteine. Das dauert ein paar Minuten.
3. Danach öffnet sich der **Editor** mit der Datei `konfiguration.json`. Ersetze die Platzhalter, die Anführungszeichen bleiben stehen:

   ```json
   {
     "lexwareApiKey": "dein-Lexware-Schlüssel",
     "anthropicApiKey": "sk-ant-…",
     "discordWebhookUrl": "https://discord.com/api/webhooks/…",
     "githubToken": "github_pat_…",
     "port": 8095,
     "abrufUhrzeit": "06:00",
     "startDatum": "2026-01-01",
     "kiModell": "claude-opus-5-5"
   }
   ```

   Ohne Discord lässt du `"discordWebhookUrl": ""` leer. Ohne `githubToken` gibt es keine automatischen Updates.
4. **Speichern** (Strg+S) und den Editor **schließen**. Erst dann läuft die Installation weiter.
5. Am Ende öffnet sich der Browser mit dem Warenbestand. Auf dem Desktop liegt jetzt die Verknüpfung **Warenbestand**.

Der Dienst startet ab jetzt bei jedem Hochfahren des Servers von selbst, auch ohne Anmeldung. Er läuft neben deinen Bots und ist nur auf dem Server selbst erreichbar (`http://localhost:8095`).

## Schritt 4: Erster Abruf

1. In der Oberfläche auf **Abruf & Einstellungen** gehen. Alle drei Schlüssel sollten „eingetragen“ zeigen. Bei Discord auf **Testnachricht senden** klicken.
2. Der erste Abruf startet kurz nach der Installation von selbst (sonst **Jetzt abrufen** klicken). Beim ersten Mal holt das Programm alle Artikel und alle Belege seit 01.01.2026 und liest alle Lieferantenbelege des Jahres aus. Das kann 10 bis 30 Minuten dauern. Du kannst die Seite schließen, der Abruf läuft weiter.
3. Danach läuft der Abruf jeden Morgen um 06:00 Uhr von selbst.

## Schritt 5: Einmalig aufräumen

1. **Artikel**: Da du in Lexware keine Artikel anlegst, macht das Programm aus den Positionsbezeichnungen deiner Rechnungen eigene Artikel. Unter **Artikel** stehen alle neuen Bezeichnungen mit einem Vorschlag: neuer Artikel, vorhandener Artikel (andere Schreibweise) oder „kein Lagerartikel“ (Versand, Rabatt …). Liste kurz durchsehen, dann **Alle Vorschläge übernehmen**. Danach kannst du Artikel umbenennen und doppelte zusammenführen. Kommt später eine neue Bezeichnung vor, erscheint sie wieder dort und in Discord.
2. **Wareneingang**: Die ausgelesenen Lieferantenrechnungen prüfen. Bei jeder neuen Position einmal den eigenen Artikel und den Faktor (z. B. Karton mit 12 Flaschen = 12) wählen. Das Programm merkt sich das, beim nächsten Mal geht es automatisch.
   Belege ohne Ware (Miete, Telefon …) sortiert die KI selbst aus. Sie stehen unten unter „Eingangsbelege ohne Ware“.
3. **Bestand**: Mit „nur negative“ filtern. Ein negativer Bestand heißt meist, dass die Ware schon 2025 da war. Diese Artikel einmal zählen: Zeile anklicken, gezählte Menge eintragen, **Bestand übernehmen**.
4. **Mindestbestand** in der Spalte eintragen. Fällt ein Artikel darunter, kommt eine Discord-Meldung.
5. Wenn die Zuordnungen nach ein paar Wochen stabil sind: im Wareneingang **„Rechnungen automatisch buchen …“** einschalten. Dann bucht das Programm Rechnungen mit nur bekannten Positionen selbst und meldet das in Discord.

---

## Im Alltag

- Lieferantenrechnungen lädst du wie gewohnt in Lexware hoch. Morgens um 06:00 holt das Programm sie und meldet in Discord „Neuer Wareneingang zu prüfen“.
- Ausgangsrechnungen senken den Bestand automatisch, sobald ihre Bezeichnungen einem Artikel zugeordnet sind. Entwürfe und stornierte Rechnungen zählen nicht.
- Kunden-Gutschriften zählen als Rückware. Ist es nur eine Preiskorrektur, stellst du das unter **Warenausgang** bei der Gutschrift um.
- Lieferanten-Gutschriften sind zuerst „nur Preiskorrektur“. Bei einer Rücksendung stellst du in der Prüfung „Rücksendung an Lieferant“ ein.
- Eine falsche Buchung kannst du unter „Gebuchte Wareneingänge“ stornieren. Der Beleg kommt dann zurück in den Eingangskorb.

## Mehrseitige Lieferantenrechnungen, alte Rechnungen, Nummern

- **Mehrseitige Rechnungen:** Die KI liest alle Seiten und alle Dateien eines Belegs. Wurde ein Beleg früher unvollständig gelesen, unter „Wareneingang“ bei dem Beleg auf **„Neu auslesen“** klicken (auch in der Liste „Eingangsbelege ohne Ware“). Schon gebuchte Belege erst unter „Gebuchte Wareneingänge“ stornieren, dann neu auslesen.
- **Selbst erstellte Rechnungen in Lexware:** Rechnungen, die du nicht mit Lexware geschrieben, sondern als PDF-Beleg (Einnahme) in Lexware hochgeladen hast, holt der Abruf automatisch, liest sie mit KI aus und zählt sie als Warenausgang. Sie stehen im Reiter „Warenausgang“ mit dem Hinweis „eigene Rechnung, als Beleg in Lexware“. Stimmt etwas nicht, dort „Neu auslesen“. Belege ohne Ware (z. B. Auszahlungen) werden erkannt und zählen nicht.
- **Rechnungen, die gar nicht in Lexware liegen:** Reiter „Warenausgang“ → „Rechnungen von Hand hochladen“. Eine oder mehrere PDFs hineinziehen, jede kurz prüfen (Nummer, Datum, Mengen) und „Als Warenausgang speichern“. Bei doppelter Rechnungsnummer warnt das Programm. Rechnungen vor dem Startdatum werden nur angezeigt und ändern den Bestand nicht. Hochgeladene Rechnungen lassen sich dort wieder löschen.
- **Neu anfangen:** Reiter „Artikel“ → „Neu anfangen“. Knopf 1 löscht alle Zuordnungen, storniert alle gebuchten Wareneingänge (nur im Programm) und löscht Artikel ohne Zählung (mit Sicherung, Zählungen bleiben). Knopf 2 liest die Wareneingangsrechnungen nochmal und legt für jede ASIN einen Artikel an. Danach „Alle Vorschläge übernehmen“.
- **Eindeutige Nummern:** Im Reiter „Artikel“ bei jedem Artikel die ASIN, Artikel- oder Produktnummer oder EAN eintragen (mehrere mit Komma). Jede Rechnungs- oder Lieferantenposition mit dieser Nummer gehört dann sicher zu diesem Artikel, egal wie sie heißt. ASINs (B0…) in Bezeichnungen merkt sich das Programm beim Zuordnen automatisch.

## Schlüssel ändern oder Discord nachträglich einrichten

1. `C:\Warenbestand\konfiguration.json` mit Rechtsklick → **Öffnen mit** → **Editor** öffnen, ändern, speichern.
2. Doppelklick auf **`NEUSTART.cmd`**.

## Updates

Updates laufen automatisch. Jedes Mal, wenn du die Oberfläche öffnest, schaut das Programm in deiner GitHub-Ablage nach einer neuen Version. Zusätzlich schaut es einmal täglich vor dem Abruf um 6 Uhr nach. Gibt es eine neue Version, wird sie eingespielt, der Dienst startet neu und die Seite lädt sich nach ein paar Sekunden neu.

- Deine Daten (`daten/`) und Schlüssel (`konfiguration.json`) werden dabei nie verändert.
- Läuft gerade ein Abruf, wartet das Update, bis er fertig ist.
- Vor jedem Update legt das Programm eine Kopie der alten Programmdateien an. Startet die neue Version nicht, kommt nach zwei Versuchen automatisch die alte Version zurück. Unter „Abruf & Einstellungen“ erscheint dann eine Meldung.
- Die aktuelle Version steht unten auf der Seite. Unter **Abruf & Einstellungen** kannst du mit **Jetzt nach Update suchen** sofort nachsehen.
- Ohne GitHub-Leseschlüssel gibt es keine automatischen Updates. Dann lädst du eine neue ZIP-Datei wie in Schritt 2, kopierst ihren Inhalt über den alten Ordner und doppelklickst `INSTALLIEREN.cmd`.

## Datensicherung

Alles liegt im Ordner `C:\Warenbestand\daten`:

- `daten.json`: Bestand, Zuordnungen, Buchungen, Zählungen
- `sicherung\`: jeden Tag eine Kopie, die letzten 60 Tage
- `protokoll.log`: was der Dienst getan hat

Kopiere den Ordner `daten` gelegentlich auch auf einen anderen Rechner oder in einen Cloud-Speicher. Belege und Bestand lassen sich jederzeit neu aus Lexware berechnen. Die Zuordnungen und Zählungen aber nur aus der Sicherung.

## Wenn etwas nicht geht

- Oberfläche zeigt „Der Dienst antwortet nicht“: Doppelklick auf `NEUSTART.cmd`.
- Rote Meldung zum Lexware-Schlüssel: Schlüssel abgelaufen oder falsch kopiert. Neu anlegen, eintragen, `NEUSTART.cmd`.
- Genaue Fehlermeldungen stehen in `daten\protokoll.log` und `daten\konsole.log`.
- Dienst ganz entfernen: PowerShell als Administrator öffnen und `C:\Warenbestand\scripts\installieren.ps1 -Entfernen` ausführen. Die Daten bleiben erhalten.

## Kosten

- Lexware: im Tarif XL enthalten.
- Claude-API: pro ausgelesenem Beleg nach Schätzung etwa 3 bis 6 Cent. Bei 5 bis 30 Lieferantenrechnungen im Monat (plus sonstige Eingangsbelege, die das Programm aussortiert) sind das wenige Euro im Monat. Der erste Abruf liest alle Belege seit Januar und kostet einmalig mehr, je nach Anzahl etwa 5 bis 15 €. Den tatsächlichen Verbrauch siehst du in der Claude-Konsole unter **Usage**.

## Datenschutz

Die PDFs der Lieferantenrechnungen werden zum Auslesen an die Claude-API von Anthropic geschickt. Anthropic bietet für die API einen Vertrag zur Auftragsverarbeitung an (in der Konsole unter den rechtlichen Bedingungen). Diesen bitte abschließen. Die Original-PDFs bleiben in Lexware, das Programm speichert nur die ausgelesenen Positionen.

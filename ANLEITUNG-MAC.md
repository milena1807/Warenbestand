# Anleitung: Warenbestand auf dem Mac einrichten

Damit läuft der Warenbestand direkt auf deinem Mac. Du brauchst etwa 20 Minuten. Die Anleitung für den Windows-Server steht in [ANLEITUNG.md](ANLEITUNG.md).

**Wichtig:** Die Schlüssel (Lexware, Claude, Discord, GitHub) gibst du nur im Installationsfenster auf deinem Mac ein. Nie in einen Chat, in eine E-Mail oder auf GitHub.

## Was anders ist als auf dem Server

- Der Dienst läuft nur, solange der Mac an ist und du angemeldet bist. Ist der Mac um 6 Uhr zugeklappt oder schläft er, holt das Programm den Abruf nach. Das passiert innerhalb einer Minute, nachdem der Mac aufgewacht ist.
- Die Oberfläche öffnest du direkt im Browser auf dem Mac, ohne Remotedesktop.
- Die Daten liegen im Ordner `Warenbestand` in deinem Benutzerordner. Time Machine sichert sie mit, wenn du Time Machine nutzt.

---

## Schritt 1: Schlüssel bereitlegen

1. **Lexware-API-Schlüssel**: hast du schon. Falls nicht: in Lexware Office unter <https://app.lexware.de/addons/public-api> anlegen. Er gilt höchstens 24 Monate. Trag dir das Ablaufdatum in den Kalender ein.
2. **Claude-API-Schlüssel** (zum Auslesen der Lieferanten-PDFs):
   - <https://platform.claude.com> öffnen und ein Konto anlegen oder dich anmelden. Das ist ein eigenes Konto mit eigener Abrechnung, getrennt von deinem claude.ai-Abo.
   - Unter **Billing** etwa 10 € Guthaben aufladen.
   - Unter **API Keys** auf **Create Key** klicken, Name „Warenbestand“, Schlüssel kopieren. Er wird nur einmal angezeigt.
3. **Discord-Webhook** (optional): im gewünschten Kanal Zahnrad → **Integrationen** → **Webhooks** → **Neuer Webhook** → **Webhook-URL kopieren**.
4. **GitHub-Leseschlüssel** (für automatische Updates):
   - Auf <https://github.com> anmelden, oben rechts auf dein Profilbild → **Settings** → ganz unten links **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   - **Token name**: `Warenbestand Updates`. **Expiration**: die längste angebotene Laufzeit wählen. Das Ablaufdatum trägst du dir in den Kalender ein.
   - **Repository access**: **Only select repositories** → `warenbestand` auswählen.
   - **Permissions** → **Repository permissions** → **Contents**: **Read-only**. Sonst nichts ändern. „Metadata: Read-only“ setzt GitHub von selbst.
   - **Generate token** klicken und den Schlüssel kopieren. Er beginnt mit `github_pat_` und wird nur einmal angezeigt.
   - Der Schlüssel kann nur diese eine Ablage lesen, nichts ändern und nichts anderes sehen.

## Schritt 2: Programm laden

1. <https://github.com/milena1807/warenbestand> öffnen und anmelden.
2. Grüner Knopf **Code** → **Download ZIP**. Safari entpackt die Datei meist selbst. Sonst die ZIP-Datei im Finder doppelklicken.
3. Den Ordner `warenbestand-main` aus „Downloads“ in deinen **Benutzerordner** ziehen, das ist der Ordner mit dem Haus-Symbol. Dort in **`Warenbestand`** umbenennen.
   Nicht auf den Schreibtisch und nicht in „Dokumente“ legen, denn diese Ordner gleicht iCloud ab.

## Schritt 3: Installieren

1. Das Programm **Terminal** öffnen: cmd+Leertaste drücken, „Terminal“ tippen und Enter drücken. Dann diese Zeile hineinkopieren und Enter drücken:

   ```
   bash ~/Warenbestand/INSTALLIEREN-MAC.command
   ```

   Ein Doppelklick auf die Datei funktioniert beim ersten Mal nicht. macOS meldet dann „nicht verifizierter Entwickler“, weil die Datei aus dem Internet kommt und nicht bei Apple angemeldet ist. Über das Terminal gestartet, kommt diese Meldung nicht. Die Installation hebt die Sperre für den Ordner auf, danach klappt auch der Doppelklick.
2. Fehlt Node.js, öffnet sich die Seite nodejs.org. Dort die LTS-Version für macOS (.pkg) laden und installieren, danach `INSTALLIEREN-MAC.command` noch einmal starten.
3. Das Fenster fragt nacheinander nach den vier Schlüsseln (Lexware, Claude, Discord, GitHub). Jeweils mit **cmd+V** einfügen und **Enter** drücken. Die Eingabe bleibt unsichtbar, das ist Absicht. Ohne Discord einfach Enter drücken.
4. Am Ende öffnet sich der Browser mit dem Warenbestand. Auf dem Schreibtisch liegt jetzt die Verknüpfung **Warenbestand**.

Ab jetzt startet der Dienst bei jeder Anmeldung am Mac von selbst. Er ist nur auf deinem Mac erreichbar (`http://localhost:8095`).

## Schritt 4: Erster Abruf und Aufräumen

1. Der erste Abruf startet kurz nach der Installation von selbst. Sonst unter **Abruf & Einstellungen** auf **Jetzt abrufen** klicken. Beim ersten Mal holt das Programm alle Artikel und Belege seit 01.01.2026. Das kann 10 bis 30 Minuten dauern. Der Mac sollte dabei nicht einschlafen.
2. Unter **Abruf & Einstellungen** bei Discord **Testnachricht senden** klicken.
3. **Artikel**: Da du in Lexware keine Artikel anlegst, macht das Programm aus den Positionsbezeichnungen deiner Rechnungen eigene Artikel. Unter **Artikel** stehen alle neuen Bezeichnungen mit einem Vorschlag: neuer Artikel, vorhandener Artikel (andere Schreibweise) oder „kein Lagerartikel“ (Versand, Rabatt …). Liste kurz durchsehen, dann **Alle Vorschläge übernehmen**. Danach kannst du Artikel umbenennen und doppelte zusammenführen. Kommt später eine neue Bezeichnung vor, erscheint sie wieder dort und in Discord.
4. **Wareneingang**: die ausgelesenen Lieferantenrechnungen prüfen. Neue Positionen ordnest du einmal einem Artikel zu (oder legst mit „+ neuer Artikel“ einen an) und stellst den Faktor ein (z. B. Karton mit 12 Flaschen = 12). Danach erkennt das Programm sie selbst.
5. **Bestand**: Mit „nur negative“ filtern. Diese Artikel einmal zählen: Zeile anklicken, gezählte Menge eintragen, **Bestand übernehmen**.
6. **Mindestbestand** in der Spalte eintragen.
7. Wenn die Zuordnungen nach ein paar Wochen stabil sind: im Wareneingang **„Rechnungen automatisch buchen …“** einschalten.

---

## Mehrseitige Lieferantenrechnungen, alte Rechnungen, Nummern

- **Mehrseitige Rechnungen:** Die KI liest alle Seiten und alle Dateien eines Belegs. Wurde ein Beleg früher unvollständig gelesen, unter „Wareneingang“ bei dem Beleg auf **„Neu auslesen“** klicken (auch in der Liste „Eingangsbelege ohne Ware“). Schon gebuchte Belege erst unter „Gebuchte Wareneingänge“ stornieren, dann neu auslesen.
- **Selbst erstellte Rechnungen in Lexware:** Rechnungen, die du nicht mit Lexware geschrieben, sondern als PDF-Beleg (Einnahme) in Lexware hochgeladen hast, holt der Abruf automatisch, liest sie mit KI aus und zählt sie als Warenausgang. Sie stehen im Reiter „Warenausgang“ mit dem Hinweis „eigene Rechnung, als Beleg in Lexware“. Stimmt etwas nicht, dort „Neu auslesen“. Belege ohne Ware (z. B. Auszahlungen) werden erkannt und zählen nicht.
- **Rechnungen, die gar nicht in Lexware liegen:** Reiter „Warenausgang“ → „Rechnungen von Hand hochladen“. Eine oder mehrere PDFs hineinziehen, jede kurz prüfen (Nummer, Datum, Mengen) und „Als Warenausgang speichern“. Bei doppelter Rechnungsnummer warnt das Programm. Rechnungen vor dem Startdatum werden nur angezeigt und ändern den Bestand nicht. Hochgeladene Rechnungen lassen sich dort wieder löschen.
- **Neu anfangen:** Reiter „Artikel“ → „Neu anfangen“. Knopf 1 löscht alle Zuordnungen, storniert alle gebuchten Wareneingänge (nur im Programm) und löscht Artikel ohne Zählung (mit Sicherung, Zählungen bleiben). Knopf 2 liest die Wareneingangsrechnungen nochmal und legt für jede ASIN einen Artikel an. Danach „Alle Vorschläge übernehmen“.
- **Eindeutige Nummern:** Im Reiter „Artikel“ bei jedem Artikel die ASIN, Artikel- oder Produktnummer oder EAN eintragen (mehrere mit Komma). Jede Rechnungs- oder Lieferantenposition mit dieser Nummer gehört dann sicher zu diesem Artikel, egal wie sie heißt. ASINs (B0…) in Bezeichnungen merkt sich das Programm beim Zuordnen automatisch.

## Schlüssel ändern

Im Programm **Terminal** eingeben und Enter drücken:

```
bash ~/Warenbestand/INSTALLIEREN-MAC.command schluessel
```

Dann die neuen Schlüssel eingeben. Mit Enter behältst du einen Schlüssel, den du nicht ändern willst. Danach startet der Dienst neu.

## Neustart, falls etwas hängt

Im Terminal:

```
bash ~/Warenbestand/INSTALLIEREN-MAC.command neustart
```

## Updates

Updates laufen automatisch. Jedes Mal, wenn du die Oberfläche öffnest, schaut das Programm in deiner GitHub-Ablage nach einer neuen Version. Zusätzlich schaut es einmal täglich vor dem Abruf um 6 Uhr nach. Gibt es eine neue Version, wird sie eingespielt, der Dienst startet neu und die Seite lädt sich nach ein paar Sekunden neu.

- Deine Daten (`daten/`) und Schlüssel (`konfiguration.json`) werden dabei nie verändert.
- Läuft gerade ein Abruf, wartet das Update, bis er fertig ist.
- Vor jedem Update legt das Programm eine Kopie der alten Programmdateien an. Startet die neue Version nicht, kommt nach zwei Versuchen automatisch die alte Version zurück. Unter „Abruf & Einstellungen“ erscheint dann eine Meldung.
- Die aktuelle Version steht unten auf der Seite. Unter **Abruf & Einstellungen** kannst du mit **Jetzt nach Update suchen** sofort nachsehen.
- Ohne GitHub-Leseschlüssel gibt es keine automatischen Updates. Dann lädst du eine neue ZIP-Datei wie in Schritt 2, kopierst ihren Inhalt über den alten Ordner und startest die Installationsdatei noch einmal.

## Abruf auch bei geschlossenem Mac (optional)

Soll der Mac morgens kurz aufwachen und abrufen, gib einmal im Terminal ein. Danach fragt der Mac nach deinem Passwort:

```
sudo pmset repeat wakeorpoweron MTWRFSU 05:55:00
```

Das klappt nur, wenn der Mac am Strom hängt. Rückgängig machst du es mit `sudo pmset repeat cancel`. Ohne diese Einstellung holt das Programm den Abruf einfach nach, sobald du den Mac aufklappst.

## Datensicherung

Alles liegt in `~/Warenbestand/daten`:

- `daten.json`: Bestand, Zuordnungen, Buchungen, Zählungen
- `sicherung/`: jeden Tag eine Kopie, die letzten 60 Tage
- `protokoll.log`: was der Dienst getan hat

**Time Machine** sichert den Ordner mit, wenn sie eingeschaltet ist (Systemeinstellungen → Allgemein → Time Machine). Ohne Time Machine kopierst du den Ordner `daten` gelegentlich auf einen USB-Stick oder in einen Cloud-Speicher. Belege und Bestand lassen sich jederzeit neu aus Lexware berechnen. Die Zuordnungen und Zählungen gibt es aber nur in der Sicherung.

## Wenn etwas nicht geht

- Die Oberfläche zeigt „Der Dienst antwortet nicht“: Neustart wie oben.
- Rote Meldung „Update: GitHub lehnt den Leseschlüssel ab“: Der Schlüssel ist abgelaufen. Neu anlegen (Schritt 1) und wie unter „Schlüssel ändern“ eintragen.
- Rote Meldung zum Lexware-Schlüssel: Der Schlüssel ist abgelaufen oder falsch kopiert. Neu anlegen und wie unter „Schlüssel ändern“ eintragen.
- Genaue Fehlermeldungen stehen in `~/Warenbestand/daten/protokoll.log` und `konsole.log`.
- Autostart entfernen: im Terminal `bash ~/Warenbestand/INSTALLIEREN-MAC.command entfernen`. Die Daten bleiben erhalten.

## Kosten und Datenschutz

Hier gilt dasselbe wie in [ANLEITUNG.md](ANLEITUNG.md#kosten): Das Auslesen kostet nach Schätzung etwa 3 bis 6 Cent pro Beleg. Der erste Abruf kostet einmalig etwa 5 bis 15 €. Die PDFs gehen zum Auslesen an die Claude-API. Bitte dort den Vertrag zur Auftragsverarbeitung abschließen.

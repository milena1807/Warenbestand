#!/bin/bash
# Warenbestand auf dem Mac einrichten oder aktualisieren. Doppelklick genügt.
# Beim allerersten Mal im Terminal starten:  bash ~/Warenbestand/INSTALLIEREN-MAC.command
# (macOS blockiert den Doppelklick auf Dateien aus dem Internet; danach geht auch Doppelklick).
#   ./INSTALLIEREN-MAC.command            einrichten / aktualisieren
#   ./INSTALLIEREN-MAC.command schluessel Schlüssel neu eingeben
#   ./INSTALLIEREN-MAC.command neustart   Dienst neu starten
#   ./INSTALLIEREN-MAC.command entfernen  Autostart entfernen (Daten bleiben)
set -u
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
NODE_BIN="$(command -v node || echo node)"
cd "$(dirname "$0")" || exit 1
ORDNER="$(pwd)"
LABEL="de.warenbestand.dienst"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
KONFIG="$ORDNER/konfiguration.json"
MODUS="${1:-}"

blau() { printf "\n\033[1;36m%s\033[0m\n" "$1"; }
gruen() { printf "\033[0;32m%s\033[0m\n" "$1"; }
rot() { printf "\033[0;31m%s\033[0m\n" "$1"; }
ende() { echo; read -r -p "Zum Schließen Enter drücken " _; exit "${1:-0}"; }

port() { node -e "try{console.log(JSON.parse(require('fs').readFileSync('$KONFIG','utf8')).port||8095)}catch{console.log(8095)}" 2>/dev/null || echo 8095; }

stoppen() {
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  for _ in $(seq 1 10); do launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break; sleep 1; done
}

starten() {
  stoppen
  local fehler
  if ! fehler="$(launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>&1)"; then
    rot "launchctl meldet: $fehler"
    launchctl load -w "$PLIST" 2>&1 || true
  fi
  local p; p="$(port)"
  for _ in $(seq 1 30); do
    sleep 1
    if curl -fs "http://127.0.0.1:$p/api/state" >/dev/null 2>&1; then
      gruen "Der Dienst läuft: http://127.0.0.1:$p"
      open "http://127.0.0.1:$p/"
      return 0
    fi
  done
  rot "Der Dienst antwortet noch nicht."
  echo "Zustand des Autostarts:"
  launchctl print "gui/$(id -u)/$LABEL" 2>&1 | grep -E "state =|last exit|runs =|program =" | sed 's/^/   /'
  if [ -s "$ORDNER/daten/konsole.log" ]; then
    echo "Letzte Meldungen:"; tail -n 15 "$ORDNER/daten/konsole.log"
  else
    echo "Probestart direkt im Terminal (10 Sekunden):"
    ( cd "$ORDNER" && "$NODE_BIN" "$ORDNER/src/start.js" 2>&1 & pid=$!; sleep 10; kill $pid 2>/dev/null ) | head -n 20
  fi
  return 1
}

schluessel_abfragen() {
  echo "Die Schlüssel werden nur in konfiguration.json in diesem Ordner gespeichert (nur für dich lesbar)."
  echo "Einfügen mit cmd+V, dann Enter. Die Eingabe bleibt aus Sicherheitsgründen unsichtbar."
  echo "Einfach Enter drücken, um einen schon eingetragenen Wert zu behalten."
  echo
  read -r -s -p "Lexware-API-Schlüssel: " WB_LEXWARE; echo
  read -r -s -p "Claude-API-Schlüssel (beginnt mit sk-ant-): " WB_CLAUDE; echo
  read -r -s -p "Discord-Webhook-Adresse (optional, '-' zum Ausschalten): " WB_DISCORD; echo
  read -r -s -p "GitHub-Leseschlüssel für automatische Updates (beginnt mit github_pat_): " WB_GITHUB; echo
  WB_LEXWARE="$WB_LEXWARE" WB_CLAUDE="$WB_CLAUDE" WB_DISCORD="$WB_DISCORD" WB_GITHUB="$WB_GITHUB" node "$ORDNER/scripts/konfig-schreiben.mjs" "$KONFIG" || return 1
  unset WB_LEXWARE WB_CLAUDE WB_DISCORD WB_GITHUB
}

case "$MODUS" in
  entfernen)
    stoppen; rm -f "$PLIST"
    gruen "Autostart entfernt. Die Daten im Ordner 'daten' bleiben erhalten."; ende 0 ;;
  neustart)
    [ -f "$PLIST" ] || { rot "Noch nicht eingerichtet. Bitte zuerst ohne Zusatz starten."; ende 1; }
    starten; ende $? ;;
  schluessel)
    schluessel_abfragen && { [ -f "$PLIST" ] && starten; }; ende $? ;;
esac

echo "Warenbestand wird eingerichtet im Ordner: $ORDNER"
# Download-Sperre von macOS (Quarantäne) für diesen Ordner aufheben, damit spätere Doppelklicks funktionieren
xattr -dr com.apple.quarantine "$ORDNER" 2>/dev/null || true
chmod +x "$ORDNER/INSTALLIEREN-MAC.command" 2>/dev/null || true
case "$ORDNER" in
  */Downloads/*|*/Desktop/*|*/Documents/*|*"Mobile Documents"*)
    rot "Hinweis: Der Ordner liegt in Downloads, Schreibtisch oder Dokumente."
    echo "Besser ist ein eigener Ordner direkt im Benutzerordner, z. B. $HOME/Warenbestand"
    echo "(dort stört keine iCloud-Synchronisierung und macOS fragt nicht nach Zugriffsrechten)."
    read -r -p "Trotzdem hier einrichten? (j/n) " a; [ "$a" = "j" ] || ende 1 ;;
esac

blau "1/4  Node.js prüfen …"
NODE="$(command -v node || true)"
for p in /opt/homebrew/bin/node /usr/local/bin/node; do [ -z "$NODE" ] && [ -x "$p" ] && NODE="$p"; done
VERSION=0
[ -n "$NODE" ] && VERSION="$("$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$VERSION" -lt 22 ]; then
  if command -v brew >/dev/null 2>&1; then
    echo "Node.js wird mit Homebrew installiert …"
    brew install node && NODE="$(command -v node)"
  else
    rot "Node.js fehlt (oder ist zu alt)."
    echo "Bitte auf https://nodejs.org die LTS-Version für macOS (.pkg) laden und installieren,"
    echo "danach diese Datei noch einmal starten."
    open "https://nodejs.org/de/download"
    ende 1
  fi
fi
export PATH="$(dirname "$NODE"):$PATH"
NODE_BIN="$NODE"
gruen "Node.js $("$NODE" -v) gefunden."

blau "2/4  Benötigte Bausteine laden …"
npm install --omit=dev --no-fund --no-audit || { rot "npm install ist fehlgeschlagen."; ende 1; }
gruen "Bausteine geladen."

blau "3/4  Schlüssel …"
if [ ! -f "$KONFIG" ] || grep -q 'HIER-' "$KONFIG"; then
  schluessel_abfragen || ende 1
else
  chmod 600 "$KONFIG"
  gruen "konfiguration.json ist vorhanden. (Neu eingeben: diese Datei mit dem Zusatz 'schluessel' starten, siehe Anleitung.)"
fi

blau "4/4  Autostart einrichten …"
mkdir -p "$ORDNER/daten" "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$ORDNER/src/start.js</string></array>
  <key>WorkingDirectory</key><string>$ORDNER</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$ORDNER/daten/konsole.log</string>
  <key>StandardErrorPath</key><string>$ORDNER/daten/konsole.log</string>
</dict>
</plist>
PLISTEOF
P="$(port)"
cat > "$HOME/Desktop/Warenbestand.webloc" <<WEBLOCEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>URL</key><string>http://127.0.0.1:$P/</string></dict></plist>
WEBLOCEOF
gruen "Autostart eingerichtet: Der Dienst startet bei jeder Anmeldung am Mac von selbst."
gruen "Auf dem Schreibtisch liegt die Verknüpfung „Warenbestand“."

starten; ende $?

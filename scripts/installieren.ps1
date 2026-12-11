# Richtet den Warenbestand-Dienst auf einem Windows-Server ein (oder aktualisiert ihn).
# Aufruf über INSTALLIEREN.cmd (Doppelklick). Mit -NurNeustart wird nur neu gestartet.
param([switch]$NurNeustart, [switch]$Entfernen)

$ErrorActionPreference = 'Stop'
$Ordner = Split-Path -Parent $PSScriptRoot
$Aufgabe = 'Warenbestand'

function Weiter($text) { Write-Host ""; Write-Host $text -ForegroundColor Cyan }
function Fertig($text) { Write-Host $text -ForegroundColor Green }
function Ende($code) { Write-Host ""; Read-Host "Zum Schließen Enter drücken"; exit $code }

# Als Administrator neu starten, falls nötig
$istAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $istAdmin) {
  $argumente = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($NurNeustart) { $argumente += '-NurNeustart' }
  if ($Entfernen) { $argumente += '-Entfernen' }
  Start-Process powershell -Verb RunAs -ArgumentList $argumente
  exit
}

function Stoppe-Dienst {
  if (Get-ScheduledTask -TaskName $Aufgabe -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $Aufgabe -ErrorAction SilentlyContinue }
  # Nur die node-Prozesse dieses Ordners beenden, andere Programme (z. B. Bots) bleiben unberührt
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($Ordner.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('dienst-start.cmd') -and $_.CommandLine.ToLower().Contains($Ordner.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

try {
  Set-Location $Ordner
  Write-Host "Warenbestand-Dienst im Ordner: $Ordner"

  if ($Entfernen) {
    Stoppe-Dienst
    Unregister-ScheduledTask -TaskName $Aufgabe -Confirm:$false -ErrorAction SilentlyContinue
    Fertig "Dienst entfernt. Daten im Ordner 'daten' bleiben erhalten."
    Ende 0
  }

  if (-not $NurNeustart) {
    # 1. Node.js prüfen
    Weiter "1/5  Node.js prüfen …"
    $node = Get-Command node -ErrorAction SilentlyContinue
    $version = if ($node) { [int]((& node -v).TrimStart('v').Split('.')[0]) } else { 0 }
    if ($version -lt 22) {
      if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "Node.js wird installiert (kann einige Minuten dauern) …"
        winget install --id OpenJS.NodeJS.LTS --exact --scope machine --accept-source-agreements --accept-package-agreements
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      }
      $node = Get-Command node -ErrorAction SilentlyContinue
      if (-not $node) {
        Write-Host "Node.js fehlt. Bitte von https://nodejs.org die LTS-Version (Windows Installer .msi) installieren und danach INSTALLIEREN.cmd erneut starten." -ForegroundColor Yellow
        Start-Process 'https://nodejs.org/de/download'
        Ende 1
      }
    }
    Fertig ("Node.js " + (& node -v) + " gefunden.")

    # 2. Bausteine laden
    Weiter "2/5  Benötigte Bausteine laden (npm) …"
    & npm install --omit=dev --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw "npm install ist fehlgeschlagen." }
    Fertig "Bausteine geladen."

    # 3. Konfiguration
    Weiter "3/5  Konfiguration prüfen …"
    $konfig = Join-Path $Ordner 'konfiguration.json'
    if (-not (Test-Path $konfig)) {
      Copy-Item (Join-Path $Ordner 'konfiguration.beispiel.json') $konfig
      Write-Host "Die Datei konfiguration.json wird jetzt im Editor geöffnet." -ForegroundColor Yellow
      Write-Host "Bitte die Schlüssel zwischen die Anführungszeichen einfügen, speichern (Strg+S) und den Editor schließen."
      Start-Process notepad.exe $konfig -Wait
    }
    try { Get-Content $konfig -Raw -Encoding UTF8 | ConvertFrom-Json | Out-Null } catch { throw "konfiguration.json ist fehlerhaft (Anführungszeichen oder Komma vergessen?). Bitte korrigieren und erneut starten." }
    # Nur Administratoren und das System dürfen die Datei mit den Schlüsseln lesen
    & icacls $konfig /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "$($env:USERDOMAIN)\$($env:USERNAME):F" | Out-Null
    Fertig "Konfiguration vorhanden (Zugriff nur für dich, Administratoren und das System)."

    # 4. Windows-Aufgabe anlegen: startet beim Hochfahren, läuft ohne Anmeldung
    Weiter "4/5  Dienst einrichten …"
    Stoppe-Dienst
    $aktion = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Ordner\scripts\dienst-start.cmd`"" -WorkingDirectory $Ordner
    $ausloeser = New-ScheduledTaskTrigger -AtStartup
    $konto = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $einst = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $Aufgabe -Action $aktion -Trigger $ausloeser -Principal $konto -Settings $einst -Description 'Warenbestand aus Lexware (Oberfläche: http://localhost:8095)' -Force | Out-Null

    # Verknüpfung auf dem Desktop aller Benutzer
    $port = 8095
    try { $p = (Get-Content (Join-Path $Ordner 'konfiguration.json') -Raw -Encoding UTF8 | ConvertFrom-Json).port; if ($p) { $port = $p } } catch {}
    $link = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Warenbestand.url'
    Set-Content -Path $link -Value "[InternetShortcut]`r`nURL=http://localhost:$port/" -Encoding ASCII
    Fertig "Dienst eingerichtet, Verknüpfung 'Warenbestand' auf dem Desktop."
  } else {
    Stoppe-Dienst
  }

  # 5. Starten und prüfen
  Weiter "5/5  Dienst starten …"
  Start-ScheduledTask -TaskName $Aufgabe
  $port = 8095
  try { $p = (Get-Content (Join-Path $Ordner 'konfiguration.json') -Raw -Encoding UTF8 | ConvertFrom-Json).port; if ($p) { $port = $p } } catch {}
  $ok = $false
  for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
    Start-Sleep -Seconds 1
    try { $r = Invoke-WebRequest -UseBasicParsing "http://localhost:$port/api/state" -TimeoutSec 3; $ok = $r.StatusCode -eq 200 } catch {}
  }
  if ($ok) {
    Fertig "Der Dienst läuft: http://localhost:$port"
    Start-Process "http://localhost:$port/"
  } else {
    Write-Host "Der Dienst antwortet noch nicht. Bitte daten\konsole.log ansehen." -ForegroundColor Yellow
    $log = Join-Path $Ordner 'daten\konsole.log'
    if (Test-Path $log) { Get-Content $log -Tail 15 }
  }
  Ende 0
} catch {
  Write-Host ""
  Write-Host ("FEHLER: " + $_.Exception.Message) -ForegroundColor Red
  Ende 1
}

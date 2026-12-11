@echo off
rem Startet den Warenbestand-Dienst und startet ihn nach einem Absturz nach 10 Sekunden neu.
rem Wird von der Windows-Aufgabe "Warenbestand" beim Systemstart aufgerufen.
cd /d "%~dp0.."
if not exist daten mkdir daten
:loop
node "%~dp0..\src\server.js" >> "daten\konsole.log" 2>&1
timeout /t 10 /nobreak >nul
goto loop

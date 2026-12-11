@echo off
rem Startet den Dienst neu, z. B. nach einer Aenderung in konfiguration.json.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\installieren.ps1" -NurNeustart

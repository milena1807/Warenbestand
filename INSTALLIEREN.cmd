@echo off
rem Doppelklick genuegt. Fragt nach Administratorrechten und richtet den Dienst ein (auch fuer Updates).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\installieren.ps1"

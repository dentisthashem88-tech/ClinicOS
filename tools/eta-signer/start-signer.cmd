@echo off
title ClinicOS e-invoice signer
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ClinicOS-ETA-Signer.ps1"
pause

@echo off
title Epic Spec Checker
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 ( echo Node.js is missing. Run Setup.bat first. & pause & exit /b 1 )
if not exist node_modules ( call npm install )
call npm start

@echo off
chcp 65001 >nul
node "%~dp0agent.mjs"
rem No keypress required after completion.

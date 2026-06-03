@echo off
title VocalCut Server
echo.
echo  VocalCut - Starting server...
echo.

:: Activate venv if it exists
if exist "venv\Scripts\activate.bat" (
    call venv\Scripts\activate.bat
)

python server\server.py
pause

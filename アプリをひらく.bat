@echo off
chcp 65001 > nul
echo ==============================================
echo 🎈 みんなの安全マップ ＆ まほうのおでかけアプリ
echo ==============================================
echo.
echo アプリを起動しています...
start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:5173
npm run dev
pause

# Epic Spec Checker

Search an Epic Games title, see Minimum / Recommended requirements, and check them against your PC.

## Run it (Windows)
Double-click Setup.bat. It installs what is needed, builds the installer and opens it. If building fails, use Run-Without-Installing.bat.
1. Install Node.js (LTS) from https://nodejs.org
2. Open this folder in a terminal and run:
   - `npm install`
   - `npm start`
3. Click **Settings**, paste a free Gemini key (https://aistudio.google.com), Save.
4. Search a game, click it, then **Check my PC**.

## Make an .exe installer
`npm run build`  (result is in the `dist` folder)

## Notes
- Epic data comes from Epic's unofficial store endpoints. If search fails, paste the game's store link instead.
- If the AI model name stops working, change it in Settings.
- Your API key is stored encrypted on this PC and is never shown in the window.

## What's new in 1.5
- Game search now searches Epic AND Steam, and shows which store each result came from. If one store is blocked, the other still works and the app tells you.
- Settings shows "Key saved (ends in ...1234)" and tests the key with Google ("Connected" or the exact problem).
- "Windows memory check" asks Windows for permission instead of crashing.
- Every warning gets a "How to fix" line and a button (Cleaner, Game Mode, tests, driver page, restart, administrator).
- New Updates tab: Windows Update, graphics driver download link, and one-click app updates (winget).
- Problems are written to `error.log` in %APPDATA%\epic-spec-checker instead of showing a crash window.

const { app, BrowserWindow, ipcMain, shell, safeStorage, Tray, Menu, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const si = require('systeminformation');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { createCleaner } = require('./cleaner');
const { createReaders } = require('./sensors');
const { buildFindings, summarizeCpuTest } = require('./health');
const T = require('./tests');
const { createGameMode, setPerformancePlan } = require('./gamemode');
const { createForeground } = require('./foreground');
const { createStore, storeUrl } = require('./store');
const U = require('./updates');

app.commandLine.appendSwitch('disable-frame-rate-limit'); // lets the GPU test run flat out
app.commandLine.appendSwitch('disable-gpu-vsync');
const { extractGameName, pickMatch, norm, steamNameFromPage } = require('./parse');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';
let settingsPath;

function logErr(tag, e) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()} ${tag}: ${(e && e.stack) || e}\n`); } catch {}
}
// Never show Electron's crash dialog: log the problem and show a short message instead.
process.on('uncaughtException', e => { logErr('uncaught', e); try { status('Something went wrong: ' + ((e && e.message) || e)); } catch {} });
process.on('unhandledRejection', e => { logErr('rejection', e); try { status('Something went wrong: ' + ((e && e.message) || e)); } catch {} });

function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { return {}; }
}
function saveSettings(s) {
  const tmp = settingsPath + '.tmp';
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, settingsPath); // write whole file or nothing, so the key is never lost halfway
}
function getKey() {
  const s = loadSettings();
  if (!s.apiKey) return '';
  try {
    return s.enc ? safeStorage.decryptString(Buffer.from(s.apiKey, 'base64')) : s.apiKey;
  } catch { return ''; }
}

let win = null, tray = null, quitting = false, refreshTray = () => {};

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, backgroundColor: '#111318',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true,
                      nodeIntegration: false, backgroundThrottling: false }
  });
  win.setMenuBarVisibility(false);
  win.loadFile('index.html');
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // keep running in tray
}
function showWindow() { if (!win) createWindow(); win.show(); win.focus(); }

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    app.setAppUserModelId('com.local.epicspecchecker');
    settingsPath = path.join(app.getPath('userData'), 'settings.json');
    createWindow();
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Epic Spec Checker (watching for games)');
    refreshTray = () => tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open', click: showWindow },
      { label: gm().isOn() ? 'Turn Game Mode OFF' : 'Turn Game Mode ON', click: async () => {
          await (gm().isOn() ? gm().disable() : gm().enable()); refreshTray(); send('game:changed', {}); } },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } }
    ]));
    refreshTray();
    tray.on('click', showWindow);
    applyStartup();
    loop();
  });
  app.on('before-quit', () => { quitting = true; if (fgInst) fgInst.stop(); });
  app.on('window-all-closed', () => {}); // stay alive in tray
}

function applyStartup() {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!loadSettings().startup });
}

/* ---------- Settings ---------- */
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-flash-latest'];
// Old saved names (1.x / 2.x) were retired by Google for new keys, so ignore them.
const getModel = () => { const m = (loadSettings().model || '').trim(); return !m || /^gemini-(1|2)\./.test(m) ? DEFAULT_MODEL : m; };

ipcMain.handle('settings:get', () => {
  const s = loadSettings(), key = getKey();
  return { hasKey: !!key, keyLast4: key ? key.slice(-4) : '', keyStored: s.apiKey ? (s.enc ? 'encrypted' : 'plain') : '',
           settingsFile: settingsPath,
           model: getModel(), country: s.country || 'IN',
           autoDetect: s.autoDetect !== false, watchClipboard: !!s.watchClipboard,
           autoCheck: s.autoCheck !== false, startup: !!s.startup, steamWatch: !!s.steamWatch };
});
ipcMain.handle('settings:set', (_, p) => {
  try {
    const s = loadSettings();
    const typed = typeof p.apiKey === 'string' ? p.apiKey.trim().replace(/^["']|["']$/g, '') : '';
    if (typed) {
      let done = false;
      try {
        if (safeStorage.isEncryptionAvailable()) { s.apiKey = safeStorage.encryptString(typed).toString('base64'); s.enc = true; done = true; }
      } catch (e) { logErr('encrypt', e); }
      if (!done) { s.apiKey = typed; s.enc = false; }
    }
    if (p.model) s.model = p.model.trim();
    if (p.country) s.country = p.country.trim().toUpperCase();
    for (const k of ['autoDetect', 'watchClipboard', 'autoCheck', 'startup', 'steamWatch']) if (typeof p[k] === 'boolean') s[k] = p[k];
    saveSettings(s);
    if (typed && getKey() !== typed) { // encrypted copy did not read back: store it plainly instead
      s.apiKey = typed; s.enc = false; saveSettings(s);
    }
    if (typed && getKey() !== typed) return { ok: false, msg: 'Could not save the key. Settings file: ' + settingsPath };
    applyStartup();
    return { ok: true, msg: typed && !/^AIza/.test(typed) ? 'Saved, but Gemini keys normally start with "AIza". Use Test key to check it.' : '' };
  } catch (e) { logErr('settings:set', e); return { ok: false, msg: 'Could not save settings: ' + e.message }; }
});
ipcMain.handle('steam:shortcut', async () => {
  const fromReg = await new Promise(res => execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamExe'],
    (e, out) => { const m = String(out || '').match(/SteamExe\s+REG_SZ\s+(.+)/i); res(m ? m[1].trim().replace(/\//g, '\\') : null); }));
  const target = fromReg || 'C:\\Program Files (x86)\\Steam\\steam.exe';
  if (!fs.existsSync(target)) return { ok: false, msg: 'Could not find Steam on this PC.' };
  const lnk = path.join(app.getPath('desktop'), 'Steam (Spec Checker).lnk');
  const ok = shell.writeShortcutLink(lnk, 'create', { target, args: '-cef-enable-debugging', icon: target, iconIndex: 0,
    description: 'Steam with game detection for Epic Spec Checker' });
  return { ok, msg: ok ? 'Shortcut created on your Desktop. Fully exit Steam (tray icon > Exit), then open Steam from "Steam (Spec Checker)".'
                       : 'Could not create the shortcut.' };
});
ipcMain.handle('win:focus', () => { showWindow(); return true; });
ipcMain.handle('link:open', async (_, key) => {
  const url = U.LINKS[key]; if (!url) return false;
  try { await shell.openExternal(url); return true; } catch (e) { logErr('link', e); return false; }
});
ipcMain.handle('pc:restart', () => { // 60 second warning; "shutdown /a" cancels it
  execFile('shutdown', ['/r', '/t', '60', '/c', 'Epic Spec Checker: restarting in 60 seconds. Run "shutdown /a" to cancel.'], () => {});
  return true;
});

/* ---------- Your PC specs ---------- */
ipcMain.handle('specs:detect', async () => {
  const [cpu, gfx, mem, disks, os] = await Promise.all([
    si.cpu(), si.graphics(), si.mem(), si.fsSize(), si.osInfo()
  ]);
  const gpus = (gfx.controllers || []).filter(c => c.model);
  gpus.sort((a, b) => (b.vram || 0) - (a.vram || 0));
  const best = gpus[0] || {};
  const freeGB = disks.length ? Math.max(...disks.map(d => d.available / 1024 ** 3)) : 0;
  return {
    cpu: `${cpu.manufacturer} ${cpu.brand}`.trim(),
    cores: cpu.physicalCores,
    gpu: best.model || '',
    vramGB: Math.round((best.vram || 0) / 1024),
    ramGB: Math.round(mem.total / 1024 ** 3),
    freeDiskGB: Math.round(freeGB),
    os: `${os.distro} ${os.release}`.trim()
  };
});

/* ---------- Game search + requirements (Epic first, Steam as backup) ---------- */
const store = createStore({ fetchFn: (...a) => fetch(...a), UA, getCountry: () => loadSettings().country || 'IN' });
ipcMain.handle('epic:search', async (_, name) => {
  name = String(name || '').slice(0, 120);
  const r = await store.search(name);
  if (!r.items.length && getKey()) { // still nothing: ask the AI to fix the spelling
    try {
      const body = await callAI(getKey(), {
        contents: [{ parts: [{ text: `A person typed this PC game name with possible spelling mistakes: "${name}". Reply ONLY with JSON {"corrected":"the most likely real game title"}.` }] }],
        generationConfig: { responseMimeType: 'application/json' } });
      const t = (body?.candidates?.[0]?.content?.parts || []).map(p => p.text).join('');
      const fixed = String(JSON.parse(t.replace(/^```json\s*|```$/gim, '')).corrected || '').slice(0, 100);
      if (fixed && norm(fixed) !== norm(name)) {
        const r2 = await store.search(fixed);
        if (r2.items.length) return { ...r2, suggestion: r2.items[0], notes: [...r.notes, `Showing results for "${fixed}".`] };
      }
    } catch { /* AI is optional */ }
  }
  return r;
});
ipcMain.handle('epic:requirements', (_, id, hint) => store.requirements(id, hint));
ipcMain.handle('open:store', (_, id) => { const u = storeUrl(id); if (!u) return false; shell.openExternal(u); return true; });

/* ---------- AI check (Gemini) ---------- */
ipcMain.handle('ai:analyze', async (_, { game, requirements, specs }) => {
  const key = getKey();
  if (!key) throw new Error('Add your Gemini API key in Settings first.');

  const prompt = `You are a PC gaming hardware expert. Compare the player's PC with the game's requirements.
Game: ${game}
Requirements (from the store):
${JSON.stringify(requirements)}

Player's PC:
${JSON.stringify(specs)}

Reply ONLY with JSON in this exact shape:
{
 "verdict": "below_minimum" | "meets_minimum" | "meets_recommended",
 "runs": "yes" | "barely" | "no",
 "quality": "the best graphics level this PC can use: Ultra | High | Medium | Low | Not playable",
 "fps": "realistic FPS range at that quality, e.g. 30-45, marked as an estimate",
 "bottleneck": "the one part holding this PC back most (CPU, GPU, RAM, Storage or none)",
 "summary": "2 short sentences in simple English",
 "expected": "resolution, settings and rough FPS, marked as an estimate",
 "parts": [ { "part": "CPU|GPU|RAM|Storage|OS", "status": "ok|warn|fail", "note": "short reason", "fix": "if status is warn or fail: one short, practical way to fix or work around it (for example lower a setting, close apps, update the driver, upgrade this part). Empty text if ok." } ],
 "tips": ["up to 3 short, practical tips"]
}
Be honest when unsure. If the store gave no requirements, say so and judge from general knowledge of the game.`;

  const body = await callAI(key, { contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json' } });
  let text = body?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  text = text.replace(/^```json\s*|^```\s*|```$/gim, '').trim();
  try { return JSON.parse(text); }
  catch { throw new Error('AI returned an unreadable answer. Try again.'); }
});

// Tries the chosen model, then others if Google says the model is retired/unknown. Remembers the one that works.
async function callAI(key, payload) {
  const first = getModel();
  const list = [first, ...FALLBACK_MODELS.filter(m => m !== first)];
  let lastErr;
  for (const m of list) {
    try {
      const body = await callGemini(key, m, payload);
      if (m !== first) { try { const st = loadSettings(); st.model = m; saveSettings(st); } catch {} }
      return body;
    } catch (e) {
      lastErr = e;
      if (!/no longer available|not found|not supported|is not available|deprecated|HTTP 404/i.test(e.message)) throw e;
    }
  }
  throw lastErr;
}
async function callGemini(key, model, payload) {
  let r;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(45000)
    });
  } catch (e) { throw new Error('Could not reach Google (' + (e.name === 'TimeoutError' ? 'timed out' : e.message) + '). Check your internet.'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error?.message || `AI request failed (HTTP ${r.status})`);
  return body;
}
ipcMain.handle('ai:testKey', async (_, typed) => {
  const key = (typeof typed === 'string' && typed.trim()) || getKey();
  if (!key) return { ok: false, msg: 'No key saved yet.' };
  try {
    await callAI(key, { contents: [{ parts: [{ text: 'Reply with the word OK.' }] }], generationConfig: { maxOutputTokens: 20 } });
    return { ok: true, msg: 'Connected. The key works.' };
  } catch (e) { return { ok: false, msg: e.message }; }
});

/* ---------- Auto-detect (runs in the background) ---------- */
let lastKey = '', lastClip = '', lastErr = '', steamState = '', fgInst = null;
function fg() {
  if (!fgInst) { fgInst = createForeground({ spawn, fs, scriptPath: path.join(app.getPath('userData'), 'foreground.ps1'), onStatus: status }); fgInst.start(); }
  return fgInst;
}
function status(t) { if (win && !win.isDestroyed()) win.webContents.send('auto:status', t); }

async function handleCandidate(name, source) {
  const key = norm(name);
  if (!key || key === lastKey) return;
  lastKey = key;
  try {
    const match = pickMatch((await store.search(name)).items, name);
    if (match && win && !win.isDestroyed()) win.webContents.send('auto:game', { title: match.title, slug: match.slug, source });
  } catch (e) { status(e.message); }
}

async function tick() {
  const s = loadSettings();
  const boostOn = !!s.gameSnap && s.autoBoost !== false;
  if (s.autoDetect !== false || boostOn) {
    try {
      const w = fg().latest();
      if (w && boostOn) await gm().boost(w);
      if (w && s.autoDetect !== false) {
        const name = extractGameName(w.title || '', (w.owner && (w.owner.path || w.owner.name)) || '');
        if (name) await handleCandidate(name, 'browser');
      }
      if (lastErr) { lastErr = ''; status('Watching for games'); }
    } catch (e) {
      if (e.message !== lastErr) { lastErr = e.message; status('Window detection unavailable: ' + e.message); }
    }
  }
  if (s.steamWatch) {
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 1200);
      const r = await fetch('http://127.0.0.1:8080/json', { signal: ctrl.signal }); clearTimeout(t);
      const pages = await r.json();
      if (steamState !== 'on') { steamState = 'on'; status('Steam connected'); }
      for (const pg of pages) { const name = steamNameFromPage(pg); if (name) { await handleCandidate(name, 'steam'); break; } }
    } catch {
      if (steamState !== 'off') { steamState = 'off'; status('Steam waiting: open Steam from the "Steam (Spec Checker)" shortcut'); }
    }
  }
  if (s.watchClipboard) {
    const text = (clipboard.readText() || '').trim();
    if (text !== lastClip) {
      lastClip = text;
      const looksLikeName = /^[\p{L}\p{N} :'’&!.,\-–]{3,60}$/u.test(text) && !/^\d+$/.test(text)
        && !text.split(/\s+/).some(w => w.length > 24);
      if (looksLikeName) await handleCandidate(text, 'clipboard');
    }
  }
}
async function loop() {
  try { await tick(); } catch {}
  setTimeout(loop, 2000);
}


/* ---------- Cleaner / optimise ---------- */
const run = (cmd, args) => new Promise(res =>
  execFile(cmd, args, { windowsHide: true }, (e, out) => res({ e, out: String(out || '') })));

const sys = {
  takeown: p => run('takeown', ['/f', p, '/d', 'y']),
  grant: p => run('icacls', [p, '/grant', '*S-1-5-32-544:F']),
  emptyRecycle: () => run('powershell', ['-NoProfile', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue']),
  scheduleDelete: async list => {
    const dir = app.getPath('userData');
    const listFile = path.join(dir, 'pending-delete.txt'), script = path.join(dir, 'pending-delete.ps1');
    fs.writeFileSync(listFile, list.join('\n'), 'utf8');
    fs.writeFileSync(script, [
      'param($listFile)',
      "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\",SetLastError=true,CharSet=CharSet.Unicode)] public static extern bool MoveFileEx(string a, string b, int c);' -Name W -Namespace N",
      'Get-Content -LiteralPath $listFile -Encoding UTF8 | ForEach-Object { if ($_) { [void][N.W]::MoveFileEx($_, $null, 4) } }'
    ].join('\r\n'), 'utf8');
    const r = await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, listFile]);
    return r.e ? 0 : list.length;
  }
};

let cleanerInst = null;
function getCleaner() {
  if (!cleanerInst) cleanerInst = createCleaner({
    env: {
      temp: os.tmpdir(),
      localAppData: process.env.LOCALAPPDATA || '',
      systemRoot: process.env.SystemRoot || 'C:\\Windows',
      programData: process.env.ProgramData || 'C:\\ProgramData',
      downloads: app.getPath('downloads'),
      steamDir: path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam')
    }, sys
  });
  return cleanerInst;
}
async function isAdmin() { return !(await run('fltmc', [])).e; } // fltmc only succeeds when elevated

ipcMain.handle('cleaner:admin', () => isAdmin());
ipcMain.handle('cleaner:scan', () => getCleaner().scan());
ipcMain.handle('cleaner:clean', (_, p) => {
  const ids = Array.isArray(p?.ids) ? p.ids.filter(x => typeof x === 'string') : [];
  const installers = Array.isArray(p?.installers) ? p.installers.filter(x => typeof x === 'string') : [];
  return getCleaner().clean({ ids, installers });
});
ipcMain.handle('cleaner:force', async () => getCleaner().force({ isAdmin: await isAdmin() }));
ipcMain.handle('cleaner:relaunchAdmin', () => {
  const q = x => String(x).replace(/'/g, "''");
  const extra = app.isPackaged ? '' : ` -ArgumentList '"${q(app.getAppPath())}"'`;
  try {
    const p = spawn('powershell', ['-NoProfile', '-Command',
      `Start-Sleep 2; Start-Process -FilePath '${q(process.execPath)}' -Verb RunAs${extra}`],
      { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', e => { logErr('relaunch', e); quitting = false; status('Could not restart as administrator.'); });
    p.unref();
  } catch (e) { logErr('relaunch', e); return false; }
  quitting = true; app.quit();
  return true;
});
ipcMain.handle('opt:startup', () => { shell.openExternal('ms-settings:startupapps'); return true; });
ipcMain.handle('opt:power', async (_, mode) => {
  if (mode === 'balanced') {
    const r = await run('powercfg', ['/setactive', '381b4222-f694-41f0-9685-ff5bb260df2e']);
    return r.e ? 'Could not switch the power plan.' : 'Power plan set to Balanced.';
  }
  return (await setPerformancePlan(run)) ? 'Power plan set to maximum performance.' : 'A high performance plan is not available on this PC.';
});

/* ---------- Health, tests, Game Mode ---------- */
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };
let readers = null, gmInst = null, testStop = false;
const R = () => readers || (readers = createReaders({ run, fetchFn: fetch, si, fsp: fs.promises, tmpdir: os.tmpdir(), join: path.join }));
const gm = () => gmInst || (gmInst = createGameMode({
  run,
  load: () => loadSettings().gameSnap || null,
  save: snap => { const st = loadSettings(); if (snap) st.gameSnap = snap; else delete st.gameSnap; saveSettings(st); }
}));
const clamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Math.floor(+v || d)));

ipcMain.handle('health:sensors', () => R().readSensors());
ipcMain.handle('health:drives', async () => { const [disks, battery] = await Promise.all([R().readDisks(), R().readBattery()]); return { disks, battery }; });
ipcMain.handle('health:check', async () => {
  const r = R();
  const [disks, battery, sensors, events, drivers, pendingReboot, fsz, mem] = await Promise.all([
    r.readDisks(), r.readBattery(), r.readSensors().catch(() => null), r.readEvents(), r.readDrivers(), r.pendingReboot(),
    si.fsSize().catch(() => []), si.mem().catch(() => null)]);
  const admin = await isAdmin();
  return buildFindings({
    isAdmin: admin, disks, battery, sensors, events, drivers, pendingReboot, uptimeSec: os.uptime(),
    volumes: fsz.filter(d => d.size > 0).map(d => ({ mount: d.mount, usePct: d.use })),
    memUsedPct: mem ? (mem.total - mem.available) / mem.total * 100 : null
  });
});

ipcMain.handle('test:stop', () => { testStop = true; return true; });
ipcMain.handle('test:cpu', async (_, secs) => {
  testStop = false; secs = clamp(secs, 10, 120, 30);
  let maxCpu = null, maxGpu = null, heat = false;
  const res = await T.cpuStress({
    seconds: secs,
    onTick: async s => {
      const sn = await R().readSensors().catch(() => null);
      if (sn) {
        s.cpuTemp = sn.cpu.tempC; s.clock = sn.cpu.clockMHz; s.gpuTemp = sn.gpus[0] ? sn.gpus[0].tempC : null;
        if (s.cpuTemp != null) maxCpu = Math.max(maxCpu ?? 0, s.cpuTemp);
        if (s.gpuTemp != null) maxGpu = Math.max(maxGpu ?? 0, s.gpuTemp);
        if ((s.cpuTemp ?? 0) >= 95 || (s.gpuTemp ?? 0) >= 90) heat = true; // safety stop
      }
      send('test:progress', { kind: 'cpu', t: s.t, of: secs, ops: s.ops, cpuTemp: s.cpuTemp, clock: s.clock });
    },
    shouldStop: () => testStop || heat
  });
  res.maxCpuTemp = maxCpu; res.maxGpuTemp = maxGpu; res.stoppedForHeat = heat; res.cancelled = testStop && !heat;
  return { ...res, summary: summarizeCpuTest(res) };
});

ipcMain.handle('test:gpu', async (_, secs) => {
  testStop = false; secs = clamp(secs, 10, 60, 20);
  const gw = new BrowserWindow({ width: 640, height: 360, title: 'GPU test', backgroundColor: '#000', parent: win || undefined,
    webPreferences: { preload: path.join(__dirname, 'gpu-preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  gw.setMenuBarVisibility(false);
  gw.loadFile('gpu.html', { query: { s: String(secs) } });
  return new Promise(resolve => {
    const samples = []; let maxGpu = null, heat = false, finished = false, t = 0;
    const finish = d => {
      if (finished) return; finished = true;
      clearInterval(timer); ipcMain.removeListener('gpu:tick', onTick); ipcMain.removeListener('gpu:done', onDone);
      if (!gw.isDestroyed()) gw.close();
      const fps = (d && d.fps) || samples.map(x => x.fps);
      const lines = []; let level = 'ok';
      if (d && d.error) { resolve({ ok: false, msg: d.error }); return; }
      if (!fps.length) { resolve({ ok: false, msg: 'The GPU test was closed before it finished.' }); return; }
      const avg = Math.round(fps.reduce((a, b) => a + b, 0) / fps.length);
      const first = fps.slice(0, 3).reduce((a, b) => a + b, 0) / Math.min(3, fps.length), last = fps.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, fps.length);
      const drop = first > 0 ? Math.round((first - last) / first * 100) : 0;
      if (heat) { level = 'bad'; lines.push('Test stopped early because the GPU got too hot.'); }
      if (drop >= 20) { level = level === 'bad' ? 'bad' : 'warn'; lines.push(`Frame rate fell ${drop}% during the test. The GPU is slowing down from heat or power limits.`); }
      else lines.push('Frame rate stayed steady. No slowdown seen.');
      if (maxGpu != null) { if (maxGpu >= 85) { level = 'bad'; lines.push(`Peak GPU temperature ${maxGpu}°C is too high.`); } else if (maxGpu >= 78) { if (level === 'ok') level = 'warn'; lines.push(`Peak GPU temperature ${maxGpu}°C is high.`); } else lines.push(`Peak GPU temperature ${maxGpu}°C is fine.`); }
      else lines.push('No GPU temperature sensor, so heat could not be checked.');
      lines.push(`Average ${avg} FPS on "${(d && d.renderer) || 'unknown GPU'}". This is a load test, not a game benchmark.`);
      resolve({ ok: true, avgFps: avg, dropPct: drop, maxGpuTemp: maxGpu, stoppedForHeat: heat, samples, summary: { level, lines } });
    };
    const onTick = (_e, d) => { t++; samples.push({ t, fps: d.fps }); send('test:progress', { kind: 'gpu', t, of: secs, fps: d.fps }); };
    const onDone = (_e, d) => finish(d);
    ipcMain.on('gpu:tick', onTick); ipcMain.on('gpu:done', onDone);
    gw.on('closed', () => finish(null));
    const timer = setInterval(async () => {
      const sn = await R().readSensors().catch(() => null);
      const g = sn && sn.gpus[0];
      if (g && g.tempC != null) { maxGpu = Math.max(maxGpu ?? 0, g.tempC); if (samples.length) { samples[samples.length - 1].gpuTemp = g.tempC; } if (g.tempC >= 90) { heat = true; finish({ fps: samples.map(x => x.fps), renderer: 'GPU' }); } }
      if (testStop) finish({ fps: samples.map(x => x.fps), renderer: 'GPU' });
    }, 1000);
  });
});

ipcMain.handle('test:disk', () => T.diskTest({ dir: os.tmpdir(), sizeMB: 512 }));
ipcMain.handle('test:ram', () => T.ramTest({ mb: 1024 }));
// mdsched.exe needs administrator rights, so it must be started through Windows' permission prompt.
ipcMain.handle('test:memdiag', () => new Promise(resolve => {
  const fail = 'The memory check did not start (permission was refused or blocked). You can also press the Windows key + R, type mdsched.exe and press Enter.';
  try {
    const p = spawn('powershell', ['-NoProfile', '-Command', 'Start-Process -FilePath mdsched.exe -Verb RunAs'], { windowsHide: true, stdio: 'ignore' });
    p.on('error', e => { logErr('mdsched', e); resolve({ ok: false, msg: fail }); });
    p.on('exit', code => resolve(code === 0 ? { ok: true, msg: 'Windows Memory Diagnostic opened. Choose "Restart now and check for problems".' } : { ok: false, msg: fail }));
  } catch (e) { logErr('mdsched', e); resolve({ ok: false, msg: fail }); }
}));
ipcMain.handle('sensors:openLhm', () => { shell.openExternal(U.LINKS.lhm); return true; });

ipcMain.handle('game:state', () => { const s = loadSettings(); return { on: gm().isOn(), since: s.gameSnap ? s.gameSnap.at : null, autoBoost: s.autoBoost !== false }; });
ipcMain.handle('game:toggle', async (_, on) => { const r = await (on ? gm().enable() : gm().disable()); refreshTray(); return r; });
ipcMain.handle('game:apps', () => gm().listApps());
ipcMain.handle('game:close', (_, pids) => gm().closeApps((Array.isArray(pids) ? pids : []).filter(Number.isInteger)));
ipcMain.handle('game:autoBoost', (_, v) => { const s = loadSettings(); s.autoBoost = !!v; saveSettings(s); return true; });


/* ---------- Updates: apps (winget), Windows, GPU driver ---------- */
let offeredIds = new Set();
ipcMain.handle('updates:apps', () => new Promise(resolve => {
  execFile('winget', ['upgrade', '--accept-source-agreements'], { windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (e, out) => {
    if (e && e.code === 'ENOENT') return resolve({ ok: false, missing: true, msg: 'winget (Windows Package Manager) is not installed. Install or update "App Installer" from the Microsoft Store, then try again.' });
    const list = U.parseWingetUpgrade(String(out || ''));
    if (e && !list.length && !/no installed package|no applicable/i.test(String(out || ''))) return resolve({ ok: false, msg: 'winget could not check for updates: ' + (e.killed ? 'timed out' : e.message) });
    offeredIds = new Set(list.map(x => x.id));
    resolve({ ok: true, list });
  });
}));
ipcMain.handle('updates:install', (_, id) => new Promise(resolve => {
  if (typeof id !== 'string' || !U.ID_RE.test(id) || !offeredIds.has(id)) return resolve({ ok: false, msg: 'That app is not in the update list. Check for updates again.' });
  execFile('winget', ['upgrade', '--id', id, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'],
    { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 }, (e, out) => {
      if (e) {
        const tail = String(out || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
        return resolve({ ok: false, msg: (e.killed ? 'Timed out. ' : '') + (tail || e.message) + ' If the app is open, close it and try again.' });
      }
      offeredIds.delete(id); resolve({ ok: true, msg: 'Updated.' });
    });
}));
ipcMain.handle('updates:gpu', async () => {
  const [gfx, drivers] = await Promise.all([si.graphics().catch(() => ({ controllers: [] })), R().readDrivers().catch(() => [])]);
  return (gfx.controllers || []).filter(c => c.model).map(c => {
    const vendor = U.gpuVendor(`${c.vendor || ''} ${c.model}`);
    const d = (drivers || []).find(x => x && x.Name && String(x.Name).toLowerCase().includes(String(c.model).toLowerCase().slice(0, 12)));
    return { name: c.model, vendor, driverVersion: c.driverVersion || '', driverDate: d && d.Date ? String(d.Date).slice(0, 10) : '', link: U.GPU_LINK[vendor] };
  });
});

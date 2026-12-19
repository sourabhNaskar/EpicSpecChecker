const $ = id => document.getElementById(id);
let current = null; // { title, slug, details }
let S = { hasKey: false, autoCheck: true };

function esc(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }

/* ---------- Settings ---------- */
function showKeyState(kind, text) { $('keyState').className = 'keystate ' + kind; $('keyState').textContent = text; }
async function testSavedKey(typed) {
  $('btnTestKey').disabled = true; $('keyMsg').className = 'msg'; $('keyMsg').textContent = 'Testing with Google...';
  const r = await api.testKey(typed || '');
  $('btnTestKey').disabled = false;
  if (r.ok) { showKeyState('ok', '\u2713 Connected. ' + (typed ? 'This key works.' : 'Saved key ends in ...' + S.keyLast4 + ' and works.')); $('keyMsg').textContent = ''; }
  else { showKeyState('bad', '\u2717 Key problem'); $('keyMsg').className = 'msg err'; $('keyMsg').textContent = r.msg; }
  return r;
}
async function loadSettings() {
  S = await api.getSettings();
  $('model').value = S.model; $('country').value = S.country;
  if (S.hasKey) showKeyState('ok', `\u2713 Key saved (ends in ...${S.keyLast4}). You do not need to paste it again.`);
  else showKeyState('no', 'No key saved yet. Paste your Gemini key below.');
  $('chkAuto').checked = S.autoDetect; $('chkAutoCheck').checked = S.autoCheck;
  $('chkClip').checked = S.watchClipboard; $('chkSteam').checked = S.steamWatch; $('chkStartup').checked = S.startup;
  $('status').textContent = S.autoDetect ? 'Watching for games' : 'Auto-detect is off';
}
$('btnSettings').onclick = async () => {
  await loadSettings(); $('key').value = ''; $('keyMsg').textContent = ''; $('dlg').showModal();
  if (S.hasKey) testSavedKey('');
};
$('btnTestKey').onclick = () => { const typed = $('key').value.trim(); if (!typed && !S.hasKey) { showKeyState('no', 'Paste a key first.'); return; } testSavedKey(typed); };
$('btnSteam').onclick = async () => { const r = await api.steamShortcut(); $('steamMsg').textContent = r.msg; };
$('btnClose').onclick = () => $('dlg').close();
$('btnSave').onclick = async () => {
  const r = await api.setSettings({
    apiKey: $('key').value, model: $('model').value, country: $('country').value,
    autoDetect: $('chkAuto').checked, autoCheck: $('chkAutoCheck').checked,
    watchClipboard: $('chkClip').checked, steamWatch: $('chkSteam').checked, startup: $('chkStartup').checked
  });
  if (!r.ok) { $('keyMsg').className = 'msg err'; $('keyMsg').textContent = r.msg; return; } // keep the dialog open
  const hadTyped = !!$('key').value.trim();
  await loadSettings();
  if (hadTyped) { $('key').value = ''; const t = await testSavedKey(''); if (!t.ok) return; } // show the result instead of closing
  $('dlg').close();
};
api.onStatus(t => { $('status').textContent = t; });

/* ---------- PC specs ---------- */
function fillSpecs(s) {
  $('cpu').value = s.cpu; $('gpu').value = s.gpu; $('vram').value = s.vramGB;
  $('ram').value = s.ramGB; $('disk').value = s.freeDiskGB; $('os').value = s.os;
}
function readSpecs() {
  return { cpu: $('cpu').value, gpu: $('gpu').value, vramGB: +$('vram').value, ramGB: +$('ram').value,
           freeDiskGB: +$('disk').value, os: $('os').value };
}
$('btnDetect').onclick = async () => { $('btnDetect').disabled = true; fillSpecs(await api.detectSpecs()); $('btnDetect').disabled = false; };

/* ---------- Search ---------- */
async function doSearch() {
  const q = $('q').value.trim(); if (!q) return;
  $('searchMsg').className = 'msg'; $('searchMsg').textContent = 'Searching Epic and Steam...'; $('results').innerHTML = '';
  try {
    const { items, notes, suggestion } = await api.search(q);
    $('searchMsg').textContent = items.length ? (notes.length ? notes.join('. ') + '.' : '') : 'No games found. Check the spelling, try fewer words, or paste a store link.';
    if (suggestion) {
      const dm = document.createElement('div'); dm.className = 'didyou';
      dm.innerHTML = 'Did you mean <strong></strong>?'; dm.querySelector('strong').textContent = suggestion.title;
      dm.onclick = () => loadGame(suggestion.slug, suggestion.title); $('results').appendChild(dm);
    }
    items.forEach(g => {
      const d = document.createElement('div'); d.textContent = g.title;
      const t = document.createElement('span'); t.className = 'src'; t.textContent = g.source; d.appendChild(t);
      d.onclick = () => loadGame(g.slug, g.title); $('results').appendChild(d);
    });
  } catch (e) { $('searchMsg').className = 'msg err'; $('searchMsg').textContent = e.message; }
}
$('btnSearch').onclick = doSearch;
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
$('btnLink').onclick = () => {
  const v = $('link').value;
  const ep = v.match(/epicgames\.com\/.*?\/p\/([a-z0-9-]+)/i) || v.match(/\/p\/([a-z0-9-]+)/i);
  const st = v.match(/steampowered\.com\/app\/(\d+)/i);
  if (st) return loadGame('steam:' + st[1], '');
  if (ep) return loadGame('epic:' + ep[1], ep[1]);
  $('searchMsg').className = 'msg err'; $('searchMsg').textContent = 'That link is not an Epic (/p/game-name) or Steam (/app/number) store link.';
};

/* ---------- Requirements ---------- */
async function loadGame(id, title) {
  $('reqEmpty').className = 'msg'; $('reqEmpty').classList.remove('hidden'); $('reqEmpty').textContent = 'Loading requirements...';
  $('reqBox').classList.add('hidden'); $('resCard').classList.add('hidden');
  try {
    const r = await api.requirements(id, title);
    current = { ...r, title: r.title || title };
    $('gameTitle').textContent = current.title + (r.source === 'steam' ? '  (Steam data)' : '');
    $('reqNote').textContent = r.note || '';
    $('reqRows').innerHTML = r.details.length
      ? r.details.map(d => `<tr><td>${esc(d.title)}</td><td>${esc(d.minimum) || '-'}</td><td>${esc(d.recommended) || '-'}</td></tr>`).join('')
      : '<tr><td colspan="3">The store lists no requirements for this game. The AI will estimate.</td></tr>';
    $('reqEmpty').classList.add('hidden'); $('reqBox').classList.remove('hidden');
    return true;
  } catch (e) { $('reqEmpty').className = 'msg err'; $('reqEmpty').textContent = e.message; return false; }
}
$('btnStore').onclick = () => current && api.openStore(current.id);

/* ---------- Check ---------- */
const num = s => { const m = String(s || '').match(/(\d+(?:\.\d+)?)\s*GB/i); return m ? +m[1] : null; };
// which button to offer for a part that is not "ok"
function actionFor(part) {
  const p = String(part || '');
  if (/disk|storage|space/i.test(p)) return 'cleaner';
  if (/gpu|graphic|video|vram/i.test(p)) return 'gpudriver';
  if (/ram|memory/i.test(p)) return 'gamemode';
  if (/os|windows/i.test(p)) return 'winupdate';
  if (/cpu|processor/i.test(p)) return 'gamemode';
  return '';
}
function localChecks(specs) {
  const out = [];
  const find = re => current.details.find(d => re.test(d.title || ''));
  const ram = find(/memory|ram/i), disk = find(/storage|disk|hard/i);
  const rule = (label, have, d, failFix, warnFix) => {
    if (!d) return;
    const min = num(d.minimum), rec = num(d.recommended);
    if (min == null && rec == null) return;
    let status = 'ok', note = `You have ${have} GB`, fix = '';
    if (min != null && have < min) { status = 'fail'; note += `, minimum is ${min} GB`; fix = failFix; }
    else if (rec != null && have < rec) { status = 'warn'; note += `, recommended is ${rec} GB`; fix = warnFix; }
    else note += ' (enough)';
    out.push({ part: label, status, note, fix });
  };
  rule('RAM (exact)', specs.ramGB, ram, 'Not enough RAM. Add more memory (a RAM upgrade is the real fix). Meanwhile close other apps and use Game Mode.', 'Close browsers and other apps before playing, or use Game Mode.');
  rule('Free disk (exact)', specs.freeDiskGB, disk, 'Free up space: run the Cleaner and uninstall games you do not play, or install on another drive.', 'Free up some space with the Cleaner so the game and updates fit.');
  return out;
}

const VERDICT = { meets_recommended: 'Meets recommended', meets_minimum: 'Meets minimum', below_minimum: 'Below minimum' };
const ACTION_LABEL = { cleaner: 'Open Cleaner', gamemode: 'Open Game Mode', ramtest: 'Go to RAM test', cputest: 'Go to CPU test', gputest: 'Go to GPU test',
  winupdate: 'Check Windows Update', restart: 'Restart PC', admin: 'Relaunch as administrator', lhm: 'Get LibreHardwareMonitor', gpudriver: 'Update graphics driver' };
function fixBtn(a) { return a && ACTION_LABEL[a] ? `<button class="ghost fixbtn" data-act="${esc(a)}">${esc(ACTION_LABEL[a])}</button>` : ''; }
function headline(ai) {
  const runs = ai.runs || (ai.verdict === 'below_minimum' ? 'no' : ai.verdict === 'meets_minimum' ? 'barely' : 'yes');
  const cls = { yes: 'h-yes', barely: 'h-barely', no: 'h-no' }[runs] || 'h-barely';
  const title = { yes: 'Yes, this game will run on your PC', barely: 'It will run, but not smoothly', no: 'No, your PC is too weak for this game' }[runs] || 'Result';
  const rows = [['How well', ai.quality && `${ai.quality} settings`], ['Expected speed', ai.fps && `${ai.fps} FPS (estimate)`], ['Holding you back', ai.bottleneck]]
    .filter(r => r[1]).map(r => `<div><span>${esc(r[0])}</span><strong>${esc(r[1])}</strong></div>`).join('');
  return `<div class="headline ${cls}"><div class="ht">${esc(title)}</div>${rows}</div>`;
}
function partRow(p) {
  const bad = p.status === 'warn' || p.status === 'fail';
  const act = bad ? actionFor(p.part) : '';
  return `<tr><td><span class="dot d-${esc(p.status)}"></span>${esc(p.part)}</td><td>${esc(p.note)}${bad && p.fix ? `<div class="fixline"><strong>How to fix:</strong> ${esc(p.fix)}</div>` : ''}${fixBtn(act)}</td></tr>`;
}

async function runCheck() {
  if (!current) return null;
  const specs = readSpecs();
  $('btnCheck').disabled = true; $('btnCheck').textContent = 'Checking...';
  $('resCard').classList.remove('hidden'); $('resBox').innerHTML = '<div class="msg">Asking AI...</div>';
  let ai = null;
  try {
    ai = await api.analyze({ game: current.title, requirements: current.details, specs });
    const cls = ai.verdict === 'meets_recommended' ? 'b-ok' : ai.verdict === 'meets_minimum' ? 'b-warn' : 'b-bad';
    const parts = [...localChecks(specs), ...(ai.parts || [])];
    $('resBox').innerHTML = `
      ${headline(ai)}
      <span class="badge ${cls}">${esc(VERDICT[ai.verdict] || ai.verdict)}</span>
      <p>${esc(ai.summary)}</p>
      <p><strong>Expected:</strong> ${esc(ai.expected)}</p>
      <table>${parts.map(partRow).join('')}</table>
      ${(ai.tips || []).length ? `<h2 style="margin-top:14px">Tips</h2><ul>${ai.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <div class="msg">AI results are estimates, not guarantees.</div>`;
  } catch (e) {
    // The AI failed (no key, no internet...). Still show the exact RAM/disk checks and say what to do.
    const local = localChecks(specs);
    const noKey = /API key/i.test(e.message);
    $('resBox').innerHTML = `<div class="msg err">${esc(e.message)}${noKey ? ' <button class="ghost fixbtn" id="btnGoKey">Open Settings</button>' : ''}</div>` +
      (local.length ? `<h2 style="margin-top:12px">Quick check without AI</h2><table>${local.map(partRow).join('')}</table>` : '');
    const g = $('btnGoKey'); if (g) g.onclick = () => $('btnSettings').click();
  }
  $('btnCheck').disabled = false; $('btnCheck').textContent = 'Check my PC';
  return ai;
}
$('btnCheck').onclick = runCheck;

/* ---------- Auto-detected games ---------- */
function notify(title, body) {
  try {
    const n = new Notification(title, { body });
    n.onclick = () => api.focusWindow();
  } catch {}
}

api.onAutoGame(async d => {
  const from = d.source === 'clipboard' ? 'copied text' : d.source === 'steam' ? 'the Steam app' : 'your browser';
  $('autoBanner').textContent = `Detected "${d.title}" from ${from}.`;
  $('autoBanner').classList.remove('hidden');
  const ok = await loadGame(d.slug, d.title);
  if (!ok) return;
  await loadSettings();
  if (S.autoCheck && S.hasKey) {
    const ai = await runCheck();
    if (ai) notify(`${d.title}: ${VERDICT[ai.verdict] || ai.verdict}`, ai.summary || '');
  } else {
    notify(`Detected ${d.title}`, S.hasKey ? 'Click to see requirements.' : 'Click to see requirements. Add an AI key in Settings for the PC check.');
  }
});

/* ---------- Start ---------- */
(async () => { fillSpecs(await api.detectSpecs()); loadSettings(); })();

/* ---------- Tabs ---------- */
const VIEWS = { Games: 'viewGames', Clean: 'viewClean', Health: 'viewHealth', Game: 'viewGame', Updates: 'viewUpdates' };
let sensorTimer = null;
function showView(v) {
  for (const [k, id] of Object.entries(VIEWS)) $(id).classList.toggle('hidden', k !== v);
  if (v === 'Clean') refreshAdmin();
  clearInterval(sensorTimer);
  if (v === 'Health') { pollSensors(); loadDrives(); sensorTimer = setInterval(pollSensors, 2500); }
  if (v === 'Game') loadGameMode();
  if (v === 'Updates') openUpdates();
}
$('tabGames').onclick = () => showView('Games');
$('tabClean').onclick = () => showView('Clean');
$('tabHealth').onclick = () => showView('Health');
$('tabGame').onclick = () => showView('Game');
$('tabUpdates').onclick = () => showView('Updates');

/* ---------- Cleaner ---------- */
const fmt = b => b == null ? '-' : b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB'
  : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';
let scanData = null, adminNow = false;

async function refreshAdmin() {
  adminNow = await api.isAdmin();
  $('adminState').textContent = adminNow ? 'Running as administrator' : 'Not administrator (system folders may be skipped)';
  $('btnAdmin').classList.toggle('hidden', adminNow);
}
$('btnAdmin').onclick = () => {
  if (confirm('Windows will ask for permission, then the app restarts as administrator. If you click No, reopen the app from the Start menu.')) api.relaunchAdmin();
};

function selectedTotals() {
  let bytes = 0, n = 0;
  document.querySelectorAll('[data-cat]:checked').forEach(c => { const x = scanData.cats.find(k => k.id === c.dataset.cat); bytes += x.bytes || 0; n++; });
  document.querySelectorAll('[data-inst]:checked').forEach(c => { bytes += scanData.installers[+c.dataset.inst].bytes; n++; });
  return { bytes, n };
}
function updateCleanBtn() {
  const t = selectedTotals();
  $('btnClean').textContent = `Clean selected (${fmt(t.bytes)})`;
  $('btnClean').disabled = t.n === 0;
}

function renderScan() {
  const cats = scanData.cats.map(c => `
    <tr><td style="width:28px"><input type="checkbox" data-cat="${esc(c.id)}" ${c.on ? 'checked' : ''}></td>
    <td><strong>${esc(c.label)}</strong><div class="msg" style="margin:0">${esc(c.desc)}${c.denied ? ' <span class="err">Needs administrator.</span>' : ''}</div></td>
    <td style="width:110px;text-align:right">${fmt(c.bytes)}${c.files != null ? `<div class="msg" style="margin:0">${c.files} files</div>` : ''}</td></tr>`).join('');
  const inst = scanData.installers.length ? `
    <h2 style="margin-top:16px">Installers in Downloads (pick any you no longer need)</h2>
    <table>${scanData.installers.map((f, i) => `
      <tr><td style="width:28px"><input type="checkbox" data-inst="${i}"></td>
      <td>${esc(f.name)}</td><td style="width:140px;text-align:right">${fmt(f.bytes)} &middot; ${f.ageDays}d old</td></tr>`).join('')}</table>` : '';
  $('scanBox').innerHTML = `<table style="margin-top:12px">${cats}</table>${inst}`;
  $('scanBox').querySelectorAll('input').forEach(i => i.onchange = updateCleanBtn);
  $('btnClean').classList.remove('hidden'); updateCleanBtn();
}

$('btnScan').onclick = async () => {
  $('btnScan').disabled = true; $('btnScan').textContent = 'Scanning...'; $('cleanRes').innerHTML = '';
  try { scanData = await api.cleanScan(); renderScan(); }
  catch (e) { $('scanBox').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  $('btnScan').disabled = false; $('btnScan').textContent = 'Scan again';
};

function showCleanResult(r) {
  let html = `<div class="banner">Freed <strong>${fmt(r.freed)}</strong> (${r.deleted} files)${r.recycle ? ' and emptied the Recycle Bin' : ''}.</div>`;
  if (r.skippedCount) html += `<div class="msg">${r.skippedCount} files could not be deleted (in use or no permission).
    <button class="ghost" id="btnForce">Force delete these</button></div>`;
  $('cleanRes').innerHTML = html;
  const bf = $('btnForce');
  if (bf) bf.onclick = async () => {
    if (!adminNow) { alert('Force delete needs administrator. Click "Relaunch as administrator", scan and clean again, then use Force delete.'); return; }
    if (!confirm(`Take ownership of ${r.skippedCount} locked files and delete them? Files in use are removed at the next restart. Only the same junk locations are affected.`)) return;
    bf.disabled = true;
    const f = await api.cleanForce();
    $('cleanRes').innerHTML = f.ok
      ? `<div class="banner">Force delete: removed ${f.deleted} files (${fmt(f.freed)}). ${f.rebootPending ? f.rebootPending + ' will be removed at the next restart.' : ''}</div>`
      : `<div class="msg err">${esc(f.msg)}</div>`;
  };
}

$('btnClean').onclick = async () => {
  const t = selectedTotals(); if (!t.n) return;
  if (!confirm(`Delete ${t.n} selected item${t.n > 1 ? 's' : ''}? About ${fmt(t.bytes)} will be removed permanently.`)) return;
  $('btnClean').disabled = true; $('btnClean').textContent = 'Cleaning...';
  const ids = [...document.querySelectorAll('[data-cat]:checked')].map(c => c.dataset.cat);
  const installers = [...document.querySelectorAll('[data-inst]:checked')].map(c => scanData.installers[+c.dataset.inst].path);
  try { showCleanResult(await api.cleanRun({ ids, installers })); }
  catch (e) { $('cleanRes').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  scanData = await api.cleanScan(); renderScan();
};

/* ---------- Optimise ---------- */
$('btnStartup').onclick = () => api.openStartup();
$('btnHigh').onclick = async () => { $('optMsg').textContent = await api.setPower('high'); };
$('btnBal').onclick = async () => { $('optMsg').textContent = await api.setPower('balanced'); };


/* ---------- Health ---------- */
const tempCls = (v, warm, hot) => v == null ? '' : v >= hot ? 'hot' : v >= warm ? 'warm' : 'cool';
const val = (v, unit = '') => v == null ? '<span class="msg">n/a</span>' : esc(v + unit);
let lastSensors = null, testRunning = false;

function renderSensors(s) {
  lastSensors = s;
  const c = s.cpu;
  let rows = `<tr><td>CPU ${esc(c.name || '')}</td><td><span class="${tempCls(c.tempC, 80, 90)}">${val(c.tempC, '°C')}</span>
    &nbsp; load ${val(c.loadPct, '%')} &nbsp; ${val(c.clockMHz, ' MHz')}${c.powerW != null ? ' &nbsp; ' + esc(c.powerW) + ' W' : ''}</td></tr>`;
  for (const g of s.gpus) rows += `<tr><td>GPU ${esc(g.name)}</td><td><span class="${tempCls(g.tempC, 75, 85)}">${val(g.tempC, '°C')}</span>
    ${g.hotspotC != null ? ' (hot spot ' + esc(g.hotspotC) + '°C)' : ''} &nbsp; load ${val(g.loadPct, '%')} &nbsp; ${val(g.clockMHz, ' MHz')}
    &nbsp; fan ${g.fanRpm != null ? esc(g.fanRpm) + ' RPM' : val(g.fanPct, '%')}${g.powerW != null ? ' &nbsp; ' + esc(g.powerW) + ' W' : ''}
    ${(g.throttle || []).length ? '<div class="warm">Slowing down: ' + esc(g.throttle.join(', ')) + '</div>' : ''}</td></tr>`;
  const fans = s.fans.filter(f => !s.gpus.some(g => f.name.startsWith(g.name)));
  rows += `<tr><td>Fans</td><td>${fans.length ? fans.map(f => `${esc(f.name)}: ${esc(f.rpm)} RPM`).join('<br>') : '<span class="msg">n/a</span>'}</td></tr>`;
  $('sensorBox').innerHTML = `<table>${rows}</table>`;
  const missing = c.tempC == null || !fans.length;
  $('sensorHelp').innerHTML = (!s.sources.lhm && missing) ? `<div class="banner" style="margin-top:10px">
    Windows does not share CPU temperature and fan speed with normal apps. To see them, use the free tool LibreHardwareMonitor:
    <ol><li>Download and run it as administrator.</li><li>Open <strong>Options &gt; Remote Web Server &gt; Run</strong>.</li><li>Keep it running. This page fills in by itself.</li></ol>
    <button class="ghost" id="btnLhm">Get LibreHardwareMonitor</button></div>` : '';
  const b = $('btnLhm'); if (b) b.onclick = () => api.openLhm();
}
async function pollSensors() {
  if (testRunning) return;
  try { renderSensors(await api.healthSensors()); } catch (e) { $('sensorBox').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
}

async function loadDrives() {
  const { disks, battery } = await api.healthDrives();
  $('driveBox').innerHTML = disks.length ? `<table><tr><th>Drive</th><th>Type</th><th>Health</th><th>Life left</th><th>Temp</th><th>Hours on</th></tr>` +
    disks.map(d => `<tr><td>${esc(d.name)}${d.sizeGB ? ' (' + d.sizeGB + ' GB)' : ''}</td><td>${esc(d.media)} ${esc(d.bus)}</td>
      <td class="${/healthy/i.test(d.health) ? 'cool' : 'hot'}">${esc(d.health)}</td><td>${d.wearPct != null ? (100 - d.wearPct) + '%' : '<span class="msg">n/a</span>'}</td>
      <td>${val(d.tempC, '°C')}</td><td>${val(d.hours)}</td></tr>`).join('') + '</table>'
    : '<div class="msg">No drive data. Relaunch as administrator (Cleaner tab) and refresh.</div>';
  $('batBox').innerHTML = !battery.present ? '<div class="msg" style="margin-top:8px">No battery found (desktop PC).</div>'
    : `<div style="margin-top:10px"><strong>Battery:</strong> health <span class="${battery.healthPct == null ? '' : battery.healthPct >= 80 ? 'cool' : battery.healthPct >= 60 ? 'warm' : 'hot'}">${val(battery.healthPct, '%')}</span>
       &nbsp; ${val(battery.cycles, ' cycles')} &nbsp; charge ${val(battery.percent, '%')}${battery.charging ? ' (charging)' : ''}</div>`;
}
$('btnDrives').onclick = loadDrives;

$('btnHealth').onclick = async () => {
  $('btnHealth').disabled = true; $('btnHealth').textContent = 'Checking (about 15 seconds)...';
  try {
    const list = await api.healthCheck();
    const bad = list.filter(f => f.level === 'bad').length, warn = list.filter(f => f.level === 'warn').length;
    const cls = f => ({ bad: 'd-fail', warn: 'd-warn', ok: 'd-ok', info: 'd-info' })[f.level];
    $('healthBox').innerHTML = `<div class="banner">${bad ? bad + ' problem' + (bad > 1 ? 's' : '') : 'No serious problems'}${warn ? ', ' + warn + ' warning' + (warn > 1 ? 's' : '') : ''} found.</div>` +
      list.map(f => `<div class="find"><span class="dot ${cls(f)}"></span><strong>${esc(f.title)}</strong>
        <small>${esc(f.detail)}${f.fix ? ' <em>How to fix: ' + esc(f.fix) + '</em>' : ''}</small>${fixBtn(f.action)}</div>`).join('');
  } catch (e) { $('healthBox').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  $('btnHealth').disabled = false; $('btnHealth').textContent = 'Check my PC for problems';
};

/* ---------- Tests ---------- */
function chart(samples, series) {
  const W = 600, H = 120, n = Math.max(2, samples.length);
  const line = (key, color, max) => {
    const pts = samples.map((s, i) => s[key] == null ? null : `${(i / (n - 1) * W).toFixed(1)},${(H - 6 - (s[key] / max) * (H - 12)).toFixed(1)}`).filter(Boolean);
    return pts.length > 1 ? `<polyline fill="none" stroke="${color}" stroke-width="2" points="${pts.join(' ')}"/>` : '';
  };
  const legend = series.map((x, i) => `<text x="8" y="${14 + i * 14}" fill="${x.color}" font-size="11">${x.label}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${series.map(x => line(x.key, x.color, x.max)).join('')}${legend}</svg>`;
}
function resultHtml(sum) {
  const cls = { bad: 'b-bad', warn: 'b-warn', ok: 'b-ok' }[sum.level];
  const word = { bad: 'Problem found', warn: 'Needs attention', ok: 'Looks good' }[sum.level];
  return `<span class="badge ${cls}">${word}</span><ul>${sum.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
}
function setTesting(on) {
  testRunning = on;
  ['tCpu', 'tGpu', 'tDisk', 'tRam', 'tMem'].forEach(id => $(id).disabled = on);
  $('tStop').classList.toggle('hidden', !on);
}
let live = [];
api.onTestProgress(d => {
  live.push(d);
  if (d.kind === 'cpu') $('testBox').innerHTML = `<div class="msg">CPU stress test: ${d.t} of ${d.of} s</div>` +
    chart(live, [{ key: 'ops', color: '#4f8cff', max: Math.max(...live.map(x => x.ops || 1)) * 1.1, label: 'Speed' }, { key: 'cpuTemp', color: '#f5b942', max: 100, label: 'CPU temp (0-100°C)' }]);
  if (d.kind === 'gpu') $('testBox').innerHTML = `<div class="msg">GPU test: ${d.t} of ${d.of} s, ${d.fps} FPS</div>` +
    chart(live, [{ key: 'fps', color: '#3ecf8e', max: Math.max(...live.map(x => x.fps || 1)) * 1.1, label: 'FPS' }]);
});

async function runTest(kind) {
  const hasTemp = lastSensors && (lastSensors.cpu.tempC != null || lastSensors.gpus.some(g => g.tempC != null));
  if (kind === 'cpu' || kind === 'gpu') {
    const msg = hasTemp ? `Run the ${kind.toUpperCase()} test? Your PC will run at full load. Save your work first. It stops by itself if it gets too hot.`
      : `No temperature sensor found, so heat cannot be watched. Run a short test anyway? Watch your PC and click Stop if fans sound extreme or it gets very hot.`;
    if (!confirm(msg)) return;
  }
  live = []; setTesting(true); $('testBox').innerHTML = '<div class="msg">Running...</div>';
  try {
    if (kind === 'cpu') {
      const r = await api.testCpu(hasTemp ? 30 : 15);
      $('testBox').innerHTML = chart(r.samples, [{ key: 'ops', color: '#4f8cff', max: Math.max(...r.samples.map(x => x.ops || 1)) * 1.1, label: 'Speed' }, { key: 'cpuTemp', color: '#f5b942', max: 100, label: 'CPU temp (0-100°C)' }]) +
        (r.cancelled ? '<div class="msg">Test stopped by you.</div>' : '') + resultHtml(r.summary);
    } else if (kind === 'gpu') {
      const r = await api.testGpu(20);
      $('testBox').innerHTML = r.ok ? chart(r.samples, [{ key: 'fps', color: '#3ecf8e', max: Math.max(...r.samples.map(x => x.fps || 1)) * 1.1, label: 'FPS' }]) + resultHtml(r.summary)
        : `<div class="msg err">${esc(r.msg)}</div>`;
    } else if (kind === 'disk') {
      const r = await api.testDisk();
      $('testBox').innerHTML = r.ok ? `<span class="badge b-ok">Done</span><ul><li>Write speed: <strong>${r.writeMBs} MB/s</strong></li>
        <li>Read speed: <strong>${r.readMBs} MB/s</strong> (can look high because Windows caches the file)</li>
        <li>Tested on the drive that holds your Temp folder with a ${r.sizeMB} MB file, now deleted.</li>
        <li>Rough guide: HDD 80-160 MB/s, SATA SSD 400-550 MB/s, NVMe SSD 1500+ MB/s.</li></ul>` : `<div class="msg err">${esc(r.msg)}</div>`;
    } else if (kind === 'ram') {
      const r = await api.testRam();
      $('testBox').innerHTML = r.errors ? `<span class="badge b-bad">Errors found</span><ul><li>${r.errors} memory errors in ${r.testedMB} MB. Your RAM may be faulty. Run the Windows memory check and check XMP/overclock settings.</li></ul>`
        : `<span class="badge b-ok">No errors</span><ul><li>Tested ${r.testedMB} MB in ${r.seconds} s with no errors.</li><li>This is a quick test. For a full test use "Windows memory check" (needs a restart).</li></ul>`;
    }
  } catch (e) { $('testBox').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  setTesting(false);
}
$('tCpu').onclick = () => runTest('cpu'); $('tGpu').onclick = () => runTest('gpu');
$('tDisk').onclick = () => runTest('disk'); $('tRam').onclick = () => runTest('ram');
$('tMem').onclick = async () => {
  if (!confirm('Windows Memory Diagnostic needs a restart to test your RAM fully. Windows will ask for permission first. Open it now?')) return;
  const r = await api.memDiag();
  $('testBox').innerHTML = `<div class="msg ${r.ok ? '' : 'err'}">${esc(r.msg)}</div>`;
};
$('tStop').onclick = () => api.testStop();

/* ---------- Game Mode ---------- */
function renderGame(st) {
  $('gmBtn').textContent = st.on ? 'Game Mode is ON (click to turn off)' : 'Turn Game Mode ON';
  $('gmBtn').classList.toggle('on', st.on);
  $('gmState').textContent = st.on && st.since ? 'On since ' + new Date(st.since).toLocaleTimeString() : 'Off. Your normal settings are active.';
  $('gmBoost').checked = st.autoBoost;
}
async function loadGameMode() { renderGame(await api.gameState()); }
api.onGameChanged(() => { if (!$('viewGame').classList.contains('hidden')) loadGameMode(); });
$('gmBtn').onclick = async () => {
  const st = await api.gameState(); $('gmBtn').disabled = true; $('gmResult').innerHTML = '';
  const r = await api.gameToggle(!st.on);
  if (!st.on && r.steps) $('gmResult').innerHTML = '<ul>' + r.steps.map(s => `<li class="${s.ok ? 'cool' : 'warm'}">${s.ok ? 'Done' : 'Could not apply'}: ${esc(s.label)}</li>`).join('') + '</ul>';
  else if (st.on) $('gmResult').innerHTML = '<div class="banner">Your previous settings are back.</div>';
  $('gmBtn').disabled = false; loadGameMode();
};
$('gmBoost').onchange = () => api.gameAutoBoost($('gmBoost').checked);

async function loadApps() {
  $('gmApps').textContent = 'Reading...'; $('gmClose').classList.add('hidden');
  const apps = await api.gameApps();
  if (!apps.length) { $('gmApps').innerHTML = '<div class="msg">No heavy apps to close.</div>'; return; }
  $('gmApps').innerHTML = '<table>' + apps.map(a => `<tr><td style="width:28px"><input type="checkbox" data-pid="${esc(a.pid)}"></td><td>${esc(a.name)}</td><td style="text-align:right">${esc(a.mb)} MB</td></tr>`).join('') + '</table>';
  $('gmClose').classList.remove('hidden');
}
$('gmRefresh').onclick = loadApps;
$('gmClose').onclick = async () => {
  const pids = [...document.querySelectorAll('[data-pid]:checked')].map(c => +c.dataset.pid);
  if (!pids.length) return;
  if (!confirm(`Close ${pids.length} app${pids.length > 1 ? 's' : ''}? They may ask you to save your work.`)) return;
  const n = await api.gameClose(pids);
  $('gmCloseRes').innerHTML = `<div class="banner">Asked ${n} app${n === 1 ? '' : 's'} to close.</div>`;
  setTimeout(loadApps, 1500);
};


/* ---------- Fix buttons (work for any element with data-act) ---------- */
function goTo(view, btnId) { showView(view); const b = btnId && $(btnId); if (b) b.scrollIntoView({ block: 'center' }); }
async function doAction(a) {
  switch (a) {
    case 'cleaner': return goTo('Clean');
    case 'gamemode': return goTo('Game');
    case 'ramtest': return goTo('Health', 'tRam');
    case 'cputest': return goTo('Health', 'tCpu');
    case 'gputest': return goTo('Health', 'tGpu');
    case 'gpudriver': return showView('Updates');
    case 'winupdate': return api.openLink('winupdateCheck');
    case 'lhm': return api.openLhm();
    case 'restart': if (confirm('Restart the PC in 60 seconds? Save your work now. You can cancel by running "shutdown /a" in Command Prompt.')) api.restartPc(); return;
    case 'admin': if (confirm('Windows will ask for permission, then the app restarts as administrator.')) api.relaunchAdmin(); return;
  }
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-act]'); if (b) doAction(b.dataset.act); });

/* ---------- Updates ---------- */
let appsList = [], updatesOpened = false;
const GPU_NAME = { nvidia: 'NVIDIA', amd: 'AMD', intel: 'Intel', other: 'the maker' };
async function loadGpuInfo() {
  try {
    const gpus = await api.updatesGpu();
    $('uGpu').className = '';
    $('uGpu').innerHTML = gpus.length ? gpus.map(g => `<div class="find"><strong>${esc(g.name)}</strong>
      <small>Driver ${esc(g.driverVersion || 'unknown')}${g.driverDate ? ', dated ' + esc(g.driverDate) : ''}</small>
      <button class="ghost fixbtn" data-link="${esc(g.link)}">Download latest ${esc(GPU_NAME[g.vendor])} driver</button></div>`).join('')
      : '<div class="msg">No graphics card found.</div>';
  } catch (e) { $('uGpu').className = 'msg err'; $('uGpu').textContent = e.message; }
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-link]'); if (b) api.openLink(b.dataset.link); });
function openUpdates() { if (!updatesOpened) { updatesOpened = true; loadGpuInfo(); } }
$('uWin').onclick = () => api.openLink('winupdateCheck');
$('uWinOpen').onclick = () => api.openLink('winupdate');

function renderApps() {
  if (!appsList.length) { $('uAppsBox').className = 'banner'; $('uAppsBox').textContent = 'All your apps are up to date.'; $('uAll').classList.add('hidden'); return; }
  $('uAppsBox').className = '';
  $('uAppsBox').innerHTML = '<table><tr><th>App</th><th>Now</th><th>New</th><th></th></tr>' + appsList.map((a, i) =>
    `<tr><td>${esc(a.name)}</td><td>${esc(a.version)}</td><td>${esc(a.available)}</td>
     <td style="text-align:right"><button class="ghost fixbtn" data-upd="${i}">Update</button><div class="msg" id="uMsg${i}" style="margin:0"></div></td></tr>`).join('') + '</table>';
  $('uAll').classList.remove('hidden');
}
async function updateOne(i) {
  const a = appsList[i]; if (!a || a.busy) return false;
  const btn = document.querySelector(`[data-upd="${i}"]`), msg = $('uMsg' + i);
  a.busy = true; if (btn) btn.disabled = true; msg.className = 'msg'; msg.textContent = 'Updating... (can take a few minutes)';
  const r = await api.updatesInstall(a.id);
  a.busy = false;
  if (r.ok) { a.done = true; msg.className = 'msg cool'; msg.textContent = 'Updated'; if (btn) btn.classList.add('hidden'); }
  else { msg.className = 'msg err'; msg.textContent = r.msg; if (btn) btn.disabled = false; }
  return r.ok;
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-upd]'); if (b) updateOne(+b.dataset.upd); });
$('uAll').onclick = async () => {
  if (!confirm(`Update ${appsList.filter(a => !a.done).length} apps now? Windows may ask for permission, and open apps may be closed by their installers.`)) return;
  $('uAll').disabled = true;
  for (let i = 0; i < appsList.length; i++) if (!appsList[i].done) await updateOne(i);
  $('uAll').disabled = false;
};
$('uApps').onclick = async () => {
  $('uApps').disabled = true; $('uApps').textContent = 'Checking (up to a minute)...'; $('uAppsBox').className = 'msg'; $('uAppsBox').textContent = 'Checking...';
  const r = await api.updatesApps();
  $('uApps').disabled = false; $('uApps').textContent = 'Check my apps for updates';
  if (!r.ok) {
    $('uAppsBox').className = 'msg err'; $('uAppsBox').textContent = r.msg;
    if (r.missing) $('uAppsBox').innerHTML += ' <button class="ghost fixbtn" data-link="appinstaller">Open Microsoft Store</button>';
    return;
  }
  appsList = r.list; renderApps();
};

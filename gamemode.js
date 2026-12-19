'use strict';
// Game Mode: every change is saved first and can be undone. Nothing here deletes files.
const HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e27a3a8e5a', ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61';
const REGS = [
  { id: 'gamemode', key: 'HKCU\\Software\\Microsoft\\GameBar', name: 'AllowAutoGameMode', type: 'REG_DWORD', value: 1 },
  { id: 'gamemode', key: 'HKCU\\Software\\Microsoft\\GameBar', name: 'AutoGameModeEnabled', type: 'REG_DWORD', value: 1 },
  { id: 'dvr', key: 'HKCU\\System\\GameConfigStore', name: 'GameDVR_Enabled', type: 'REG_DWORD', value: 0 },
  { id: 'dvr', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', name: 'AppCaptureEnabled', type: 'REG_DWORD', value: 0 },
  { id: 'toast', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications', name: 'ToastEnabled', type: 'REG_DWORD', value: 0 }
];
const LABELS = { power: 'Power plan set to maximum performance', gamemode: 'Windows Game Mode turned on',
                 dvr: 'Background game recording (Xbox Game Bar) turned off', toast: 'Pop-up notifications muted' };

// Programs that must never be offered for closing.
const PROTECTED = /^(explorer|dwm|csrss|winlogon|services|lsass|svchost|system|taskmgr|searchhost|searchapp|shellexperiencehost|startmenuexperiencehost|textinputhost|applicationframehost|systemsettings|sihost|ctfmon|runtimebroker|securityhealth.*|msmpeng|nissrv|steam|steamwebhelper|epicgameslauncher|epicwebhelper|battle\.net|agent|eadesktop|origin|galaxyclient|riotclientservices|riotclientux|upc|ubisoftconnect|xboxapp|gamingservices|nvcontainer|nvidia.*|radeonsoftware|amdrssrcext|rtss|msiafterburner|epic spec checker|electron)$/i;
const GAME_PATH = /\\(steamapps\\common|Epic Games|GOG Galaxy\\Games|GOG Games|Riot Games|Ubisoft Game Launcher\\games|EA Games|XboxGames|Battle\.net)\\/i;

function parseRegQuery(out, name) {
  const m = String(out || '').match(new RegExp(`^\\s*${name}\\s+(REG_\\w+)\\s+(.*?)\\s*$`, 'im'));
  if (!m) return null;
  let data = m[2];
  if (m[1] === 'REG_DWORD') data = parseInt(data, 16);
  return { type: m[1], data };
}
function parseScheme(out) { const m = String(out || '').match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i); return m ? m[1] : null; }

async function findScheme(run, re) {
  const out = (await run('powercfg', ['/list'])).out;
  for (const line of String(out).split(/\r?\n/)) {
    const g = parseScheme(line), m = line.match(/\((.+?)\)/);
    if (g && m && re.test(m[1])) return g;
  }
  return null;
}
// Re-uses an existing plan when there is one, so power plans are not duplicated on every use.
async function setPerformancePlan(run) {
  for (const [guid, re] of [[ULTIMATE, /ultimate performance/i], [HIGH, /high performance/i]]) {
    const existing = await findScheme(run, re);
    if (existing && !(await run('powercfg', ['/setactive', existing])).e) return true;
    if (!(await run('powercfg', ['/setactive', guid])).e) return true;
    const d = await run('powercfg', ['/duplicatescheme', guid]), g = parseScheme(d.out);
    if (g && !(await run('powercfg', ['/setactive', g])).e) return true;
  }
  return false;
}

function filterApps(list, selfPid) {
  const a = Array.isArray(list) ? list : (list ? [list] : []);
  return a.filter(p => p && p.Id !== selfPid && p.MB >= 100 && !PROTECTED.test(String(p.ProcessName || '')))
          .map(p => ({ pid: p.Id, name: p.ProcessName, mb: p.MB })).sort((x, y) => y.mb - x.mb).slice(0, 40);
}

function createGameMode({ run, load, save, selfPid = process.pid }) {
  const boosted = new Set();

  const setPower = () => setPerformancePlan(run);

  async function enable() {
    if (load()) return { ok: true, already: true, steps: [] };
    const scheme = parseScheme((await run('powercfg', ['/getactivescheme'])).out);
    const regs = [];
    for (const r of REGS) {
      const cur = parseRegQuery((await run('reg', ['query', r.key, '/v', r.name])).out, r.name);
      regs.push({ key: r.key, name: r.name, old: cur }); // null means the value did not exist
    }
    save({ at: Date.now(), scheme, regs });              // saved BEFORE changing anything
    const steps = [];
    steps.push({ id: 'power', label: LABELS.power, ok: await setPower() });
    const done = {};
    for (const r of REGS) {
      const ok = !(await run('reg', ['add', r.key, '/v', r.name, '/t', r.type, '/d', String(r.value), '/f'])).e;
      done[r.id] = (done[r.id] === undefined ? true : done[r.id]) && ok;
    }
    for (const id of Object.keys(done)) steps.push({ id, label: LABELS[id], ok: done[id] });
    return { ok: true, steps };
  }

  async function disable() {
    const snap = load();
    if (!snap) return { ok: true, already: true };
    for (const r of snap.regs) {
      if (r.old) await run('reg', ['add', r.key, '/v', r.name, '/t', r.old.type, '/d', String(r.old.data), '/f']);
      else await run('reg', ['delete', r.key, '/v', r.name, '/f']);
    }
    if (snap.scheme) await run('powercfg', ['/setactive', snap.scheme]);
    save(null); boosted.clear();
    return { ok: true };
  }

  async function listApps() {
    const ps = "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [pscustomobject]@{ Id=$_.Id; ProcessName=$_.ProcessName; MB=[int]($_.WorkingSet64/1MB) } } | ConvertTo-Json -Compress";
    const r = await run('powershell', ['-NoProfile', '-Command', ps]);
    try { return filterApps(JSON.parse(r.out), selfPid); } catch { return []; }
  }

  // Closes politely (like clicking X): apps can ask to save. Only apps from the safe list.
  async function closeApps(pids) {
    const ok = new Set((await listApps()).map(a => a.pid));
    let closed = 0;
    for (const pid of pids) {
      if (!Number.isInteger(pid) || !ok.has(pid)) continue;
      if (!(await run('taskkill', ['/PID', String(pid)])).e) closed++;
    }
    return closed;
  }

  async function boost(win) {
    const pid = win && win.owner && win.owner.processId, p = win && win.owner && win.owner.path;
    if (!Number.isInteger(pid) || !p || !GAME_PATH.test(p) || boosted.has(pid)) return false;
    boosted.add(pid);
    return !(await run('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PriorityClass='High'`])).e;
  }

  return { enable, disable, listApps, closeApps, boost, isOn: () => !!load() };
}

module.exports = { createGameMode, setPerformancePlan, parseRegQuery, parseScheme, filterApps, GAME_PATH, REGS };

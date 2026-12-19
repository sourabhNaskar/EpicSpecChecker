'use strict';
// Reads temperatures, fans, drive health and battery. Parsers are pure so they can be tested anywhere.
const num = s => { const m = String(s ?? '').replace(',', '.').match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const round = v => (v == null ? null : Math.round(v));

/* ---------- LibreHardwareMonitor (http://localhost:8085/data.json) ---------- */
function iconKind(img = '') {
  img = img.toLowerCase();
  if (/cpu/.test(img)) return 'cpu';
  if (/nvidia|ati|amd|gpu/.test(img)) return 'gpu';
  if (/mainboard|chip|embedded|superio/.test(img)) return 'board';
  if (/hdd|ssd|nvme/.test(img)) return 'disk';
  return null;
}
function catKind(text = '', img = '') {
  const t = (text + ' ' + img).toLowerCase();
  if (/temperature/.test(t)) return 'temp';
  if (/control/.test(t)) return 'control';
  if (/fan/.test(t)) return 'fan';
  if (/clock/.test(t)) return 'clock';
  if (/load/.test(t)) return 'load';
  if (/power/.test(t)) return 'power';
  return null;
}

function parseLhm(root) {
  const r = { cpu: { name: null, tempC: null, loadPct: null, clockMHz: null, powerW: null }, gpus: [], fans: [] };
  const cpuTemps = [], cpuClocks = []; let pkgTemp = null;
  const byName = new Map();
  const gpu = n => {
    if (!byName.has(n)) {
      const g = { name: n, tempC: null, hotspotC: null, fanPct: null, fanRpm: null, loadPct: null, clockMHz: null, powerW: null };
      byName.set(n, g); r.gpus.push(g);
    }
    return byName.get(n);
  };
  (function visit(node, stack) {
    const kids = node.Children || [];
    if (kids.length) { for (const k of kids) visit(k, [...stack, node]); return; }
    if (node.Value == null || node.Value === '') return;
    const parent = stack[stack.length - 1] || {};
    const cat = catKind(parent.Text, parent.ImageURL);
    let hw = null, kind = null;
    for (let i = stack.length - 2; i >= 0; i--) { const k = iconKind(stack[i].ImageURL); if (k) { hw = stack[i]; kind = k; break; } }
    if (!hw || !cat) return;
    const v = num(node.Value), name = node.Text || '';
    if (v == null) return;
    if (kind === 'cpu') {
      r.cpu.name = r.cpu.name || hw.Text;
      if (cat === 'temp') { if (/package|tctl/i.test(name)) pkgTemp = v; else cpuTemps.push(v); }
      else if (cat === 'load' && /total/i.test(name)) r.cpu.loadPct = v;
      else if (cat === 'clock' && /core/i.test(name)) cpuClocks.push(v);
      else if (cat === 'power' && /package/i.test(name)) r.cpu.powerW = v;
    } else if (kind === 'gpu') {
      const g = gpu(hw.Text);
      if (cat === 'temp') { if (/hot ?spot/i.test(name)) g.hotspotC = v; else if (g.tempC == null || /core/i.test(name)) g.tempC = v; }
      else if (cat === 'fan') { g.fanRpm = v; r.fans.push({ name: `${hw.Text} ${name}`, rpm: v }); }
      else if (cat === 'control' && /fan/i.test(name)) g.fanPct = v;
      else if (cat === 'load' && (g.loadPct == null || /core/i.test(name))) g.loadPct = v;
      else if (cat === 'clock' && /core/i.test(name)) g.clockMHz = v;
      else if (cat === 'power' && g.powerW == null) g.powerW = v;
    } else if (cat === 'fan') {
      r.fans.push({ name: `${hw.Text} ${name}`, rpm: v });
    }
  })(root, []);
  r.cpu.tempC = pkgTemp != null ? pkgTemp : (cpuTemps.length ? Math.max(...cpuTemps) : null);
  r.cpu.clockMHz = cpuClocks.length ? cpuClocks.reduce((a, b) => a + b, 0) / cpuClocks.length : null;
  return r;
}

/* ---------- nvidia-smi ---------- */
const NV_FIELDS = 'name,temperature.gpu,fan.speed,utilization.gpu,clocks.gr,clocks.max.gr,power.draw,power.limit,clocks_throttle_reasons.active';
function throttleReasons(hex) {
  const v = parseInt(String(hex || '0'), 16) || 0, out = [];
  if (v & 0x40) out.push('hardware thermal slowdown');
  if (v & 0x20) out.push('software thermal slowdown');
  if (v & 0x08) out.push('hardware slowdown');
  if (v & 0x80) out.push('power brake slowdown');
  if (v & 0x04) out.push('power limit');
  return out;
}
function parseNvidiaCsv(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const p = line.split(',').map(s => s.trim());
    if (p.length < 9) return null;
    const n = x => (/n\/a|not supported/i.test(x) ? null : num(x));
    return { name: p[0], tempC: n(p[1]), fanPct: n(p[2]), loadPct: n(p[3]), clockMHz: n(p[4]), maxClockMHz: n(p[5]),
             powerW: n(p[6]), powerLimitW: n(p[7]), throttle: throttleReasons(p[8]) };
  }).filter(Boolean);
}

/* ---------- Drives (Get-PhysicalDisk + StorageReliabilityCounter) ---------- */
function parseDisks(json) {
  if (!json) return [];
  const a = Array.isArray(json) ? json : [json];
  return a.map(d => ({
    name: d.Name || 'Drive', media: d.Media || '', bus: d.Bus || '', health: d.Health || 'Unknown',
    sizeGB: d.Size ? Math.round(d.Size / 1e9) : null, tempC: d.Temp ?? null, wearPct: d.Wear ?? null,
    hours: d.Hours ?? null, readErrors: d.ReadErr ?? 0, writeErrors: d.WriteErr ?? 0
  }));
}

/* ---------- Battery (powercfg /batteryreport /xml) ---------- */
function parseBatteryXml(xml) {
  const g = tag => { const m = String(xml).match(new RegExp(`<${tag}>\\s*(\\d+)\\s*</${tag}>`, 'i')); return m ? +m[1] : null; };
  const design = g('DesignCapacity'), full = g('FullChargeCapacity'), cycles = g('CycleCount');
  if (!design || !full) return { present: true, healthPct: null, designMWh: design, fullMWh: full, cycles };
  return { present: true, designMWh: design, fullMWh: full, cycles, healthPct: Math.min(100, Math.round(full / design * 100)) };
}

/* ---------- Merge sources into one view ---------- */
function mergeSensors({ lhm, nvidia = [], siTempC = null, siLoad = null, siClockMHz = null }) {
  const cpu = {
    name: lhm?.cpu.name || null,
    tempC: round(lhm?.cpu.tempC ?? siTempC),
    loadPct: round(lhm?.cpu.loadPct ?? siLoad),
    clockMHz: round(lhm?.cpu.clockMHz ?? siClockMHz),
    powerW: lhm?.cpu.powerW != null ? Math.round(lhm.cpu.powerW * 10) / 10 : null
  };
  let gpus = lhm?.gpus?.length ? lhm.gpus.map(g => ({ ...g })) : [];
  if (!gpus.length) gpus = nvidia.map(n => ({ name: n.name, tempC: n.tempC, hotspotC: null, fanPct: n.fanPct, fanRpm: null,
    loadPct: n.loadPct, clockMHz: n.clockMHz, powerW: n.powerW, throttle: n.throttle }));
  else gpus.forEach(g => { // fill gaps from nvidia-smi
    const n = nvidia.find(x => g.name && (g.name.includes(x.name) || x.name.includes(g.name)));
    if (n) { for (const k of ['tempC', 'fanPct', 'loadPct', 'clockMHz', 'powerW']) if (g[k] == null) g[k] = n[k]; g.throttle = n.throttle; }
  });
  gpus = gpus.map(g => ({ ...g, tempC: round(g.tempC), hotspotC: round(g.hotspotC), loadPct: round(g.loadPct), clockMHz: round(g.clockMHz),
    fanPct: round(g.fanPct), fanRpm: round(g.fanRpm), throttle: g.throttle || [] }));
  const fans = (lhm?.fans || []).map(f => ({ name: f.name, rpm: Math.round(f.rpm) }));
  return { cpu, gpus, fans, sources: { lhm: !!lhm, nvidia: nvidia.length > 0 } };
}

/* ---------- Readers (need Windows tools; dependencies are injected) ---------- */
function createReaders({ run, fetchFn, si, fsp, tmpdir, join }) {
  let lastSiTemp = { t: 0, v: null };
  async function lhm() {
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 800);
      const r = await fetchFn('http://127.0.0.1:8085/data.json', { signal: ctrl.signal }); clearTimeout(t);
      if (!r.ok) return null;
      return parseLhm(await r.json());
    } catch { return null; }
  }
  async function nvidia() {
    let r = await run('nvidia-smi', [`--query-gpu=${NV_FIELDS}`, '--format=csv,noheader,nounits']);
    if (r.e) r = await run('nvidia-smi', [`--query-gpu=${NV_FIELDS.replace('clocks_throttle_reasons.active', 'clocks_event_reasons.active')}`, '--format=csv,noheader,nounits']);
    return r.e ? [] : parseNvidiaCsv(r.out);
  }
  async function readSensors() {
    const [l, nv] = await Promise.all([lhm(), nvidia()]);
    let siTemp = null, siLoad = null, siClock = null;
    try { siLoad = (await si.currentLoad()).currentLoad; } catch {}
    try { const s = await si.cpuCurrentSpeed(); siClock = s.avg ? s.avg * 1000 : null; } catch {}
    if (!l || l.cpu.tempC == null) {
      if (Date.now() - lastSiTemp.t > 3000) { // Windows often returns nothing here; cache to stay light
        try { const t = await si.cpuTemperature(); lastSiTemp = { t: Date.now(), v: t.main > 0 ? t.main : null }; } catch { lastSiTemp = { t: Date.now(), v: null }; }
      }
      siTemp = lastSiTemp.v;
    }
    return mergeSensors({ lhm: l, nvidia: nv, siTempC: siTemp, siLoad, siClockMHz: siClock });
  }
  async function readDisks() {
    const ps = "$ErrorActionPreference='SilentlyContinue'; Get-PhysicalDisk | ForEach-Object { $r = $_ | Get-StorageReliabilityCounter; " +
      "[pscustomobject]@{ Name=$_.FriendlyName; Media=[string]$_.MediaType; Bus=[string]$_.BusType; Health=[string]$_.HealthStatus; Size=$_.Size; " +
      "Temp=$r.Temperature; Wear=$r.Wear; Hours=$r.PowerOnHours; ReadErr=$r.ReadErrorsTotal; WriteErr=$r.WriteErrorsTotal } } | ConvertTo-Json -Compress";
    const r = await run('powershell', ['-NoProfile', '-Command', ps]);
    try { return parseDisks(JSON.parse(r.out)); } catch { return []; }
  }
  async function readBattery() {
    try { const b = await si.battery(); if (!b.hasBattery) return { present: false }; var live = b; } catch { return { present: false }; }
    const file = join(tmpdir, 'ec-battery.xml');
    const r = await run('powercfg', ['/batteryreport', '/xml', '/output', file]);
    let out = { present: true, healthPct: null, cycles: live.cycleCount || null };
    if (!r.e) { try { out = parseBatteryXml(await fsp.readFile(file, 'utf8')); await fsp.unlink(file).catch(() => {}); } catch {} }
    return { ...out, percent: live.percent, charging: !!live.isCharging };
  }
  async function readEvents() {
    const ps = "$ErrorActionPreference='SilentlyContinue'; $p='disk','Ntfs','volmgr','Microsoft-Windows-WHEA-Logger','Display','Microsoft-Windows-Kernel-Power'; " +
      "Get-WinEvent -FilterHashtable @{LogName='System'; Level=1,2,3; StartTime=(Get-Date).AddDays(-7)} | Where-Object { ($_.ProviderName -in $p) -and ($_.ProviderName -ne 'Microsoft-Windows-Kernel-Power' -or $_.Id -eq 41) -and ($_.ProviderName -ne 'Display' -or $_.Level -le 3) } | " +
      "Group-Object ProviderName | ForEach-Object { [pscustomobject]@{ Name=$_.Name; Count=$_.Count } } | ConvertTo-Json -Compress";
    const r = await run('powershell', ['-NoProfile', '-Command', ps]);
    try { const j = JSON.parse(r.out); return (Array.isArray(j) ? j : [j]).filter(Boolean); } catch { return []; }
  }
  async function readDrivers() {
    const ps = "$ErrorActionPreference='SilentlyContinue'; Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ Name=$_.Name; Version=$_.DriverVersion; Date=$_.DriverDate.ToString('yyyy-MM-dd') } } | ConvertTo-Json -Compress";
    const r = await run('powershell', ['-NoProfile', '-Command', ps]);
    try { const j = JSON.parse(r.out); return (Array.isArray(j) ? j : [j]).filter(Boolean); } catch { return []; }
  }
  async function pendingReboot() {
    const keys = ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending',
                  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'];
    for (const k of keys) if (!(await run('reg', ['query', k])).e) return true;
    return false;
  }
  return { readSensors, readDisks, readBattery, readEvents, readDrivers, pendingReboot };
}

module.exports = { num, parseLhm, parseNvidiaCsv, parseDisks, parseBatteryXml, mergeSensors, createReaders, throttleReasons };

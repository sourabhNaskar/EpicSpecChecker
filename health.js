'use strict';
// Turns raw readings into plain-language findings. Pure functions.
const ORDER = { bad: 0, warn: 1, info: 2, ok: 3 };

function buildFindings({ isAdmin = false, disks = [], battery = { present: false }, sensors = null, volumes = [], memUsedPct = null,
                         uptimeSec = 0, events = [], drivers = [], pendingReboot = false, now = Date.now() }) {
  const f = [];
  const add = (level, title, detail, fix = '', action = '') => f.push({ level, title, detail, fix, action });

  // Drives
  if (!disks.length) add('info', 'Drive health not available', 'Windows did not return drive health data.', 'Relaunch the app as administrator and try again.', isAdmin ? '' : 'admin');
  for (const d of disks) {
    const label = `${d.name}${d.sizeGB ? ` (${d.sizeGB} GB)` : ''}`;
    if (d.health && !/healthy|unknown/i.test(d.health)) add('bad', `${label}: Windows reports "${d.health}"`, 'The drive may be failing.', 'Back up important files now and check the drive.');
    else if (d.wearPct != null && d.wearPct >= 90) add('bad', `${label}: ${100 - d.wearPct}% life left`, 'The SSD is almost worn out.', 'Back up your files and plan a replacement.');
    else if (d.wearPct != null && d.wearPct >= 70) add('warn', `${label}: ${100 - d.wearPct}% life left`, 'The SSD has used most of its life.', 'Keep backups up to date.');
    else if (d.wearPct != null) add('ok', `${label}: ${100 - d.wearPct}% life left`, `Healthy${d.hours != null ? `, ${d.hours} hours powered on` : ''}.`);
    else if (/healthy/i.test(d.health)) add('ok', `${label}: Healthy`, isAdmin ? 'Windows says the drive is healthy. This drive does not report its wear level.' : 'Windows says the drive is healthy. The wear level is hidden; running as administrator may show it.', '', isAdmin ? '' : 'admin');
    if (d.tempC != null && d.tempC >= 70) add('warn', `${label}: hot (${d.tempC}°C)`, 'High drive temperature shortens its life.', 'Improve airflow around the drive.');
    if ((d.readErrors || 0) + (d.writeErrors || 0) > 0) add('warn', `${label}: read/write errors logged`, `${(d.readErrors || 0) + (d.writeErrors || 0)} errors recorded.`, 'Back up your files and watch for more errors.');
  }

  // Space and memory
  for (const v of volumes) {
    const freePct = 100 - v.usePct;
    if (freePct < 5) add('bad', `Drive ${v.mount} is almost full (${Math.round(freePct)}% free)`, 'Windows and games slow down when a drive is this full.', 'Free space in the Cleaner tab or uninstall games.', 'cleaner');
    else if (freePct < 10) add('warn', `Drive ${v.mount} is low on space (${Math.round(freePct)}% free)`, 'Keep at least 10% free for best speed.', 'Use the Cleaner tab.', 'cleaner');
  }
  if (memUsedPct != null) {
    if (memUsedPct > 90) add('warn', `Memory is ${Math.round(memUsedPct)}% used`, 'Not much RAM is free right now.', 'Close apps you do not need, or use Game Mode.', 'gamemode');
    else add('ok', `Memory use is fine (${Math.round(memUsedPct)}%)`, '');
  }
  if (uptimeSec > 14 * 86400) add('warn', `PC has not restarted for ${Math.floor(uptimeSec / 86400)} days`, 'Long uptime can cause slowdowns and pending updates.', 'Restart your PC.', 'restart');
  if (pendingReboot) add('warn', 'Windows is waiting for a restart', 'An update or install needs a restart to finish.', 'Restart your PC.', 'restart');

  // Battery
  if (battery.present) {
    if (battery.healthPct != null) {
      if (battery.healthPct < 60) add('bad', `Battery health is ${battery.healthPct}%`, 'The battery holds much less than when new.', 'Plan a battery replacement.');
      else if (battery.healthPct < 80) add('warn', `Battery health is ${battery.healthPct}%`, 'The battery is wearing out.', 'Keep it plugged in for gaming.');
      else add('ok', `Battery health is ${battery.healthPct}%`, battery.cycles ? `${battery.cycles} charge cycles.` : '');
    } else add('info', 'Battery health not reported', 'Windows did not give the battery capacity.');
  }

  // Temperatures and fans
  if (sensors) {
    const c = sensors.cpu.tempC;
    if (c == null) add('info', 'CPU temperature not available', 'Windows does not share it without a helper.', 'Install LibreHardwareMonitor (free), turn on its Remote Web Server, and keep it running.', 'lhm');
    else if (c >= 90) add('bad', `CPU is very hot right now (${c}°C)`, 'Too hot can cause slowdowns or shutdowns.', 'Clean dust, check the CPU fan and thermal paste. Turn on Game Mode only when gaming.', 'cputest');
    else if (c >= 80) add('warn', `CPU is warm (${c}°C)`, 'Fine under load, high if the PC is idle.', 'Check airflow and fans.');
    else add('ok', `CPU temperature is fine (${c}°C)`, '');
    for (const g of sensors.gpus) {
      if (g.tempC != null) {
        if (g.tempC >= 85) add('bad', `${g.name}: very hot (${g.tempC}°C)`, 'Too hot can slow the GPU or crash games.', 'Check case airflow and GPU fans.');
        else if (g.tempC >= 75) add('warn', `${g.name}: warm (${g.tempC}°C)`, 'Normal while gaming, high at idle.', '');
        else add('ok', `${g.name}: temperature is fine (${g.tempC}°C)`, '');
      }
      const thermal = (g.throttle || []).filter(t => /thermal|brake|hardware slowdown/.test(t));
      if (thermal.length) add('warn', `${g.name} is slowing down: ${thermal.join(', ')}`, 'The GPU reduces speed to protect itself.', 'Improve cooling.', 'gputest');
    }
    for (const fan of sensors.fans) if (fan.rpm === 0 && c != null && c > 70) add('warn', `${fan.name} reads 0 RPM while the CPU is warm`, 'The fan may be stopped (or idle by design).', 'Check the fan connection.');
  }

  // Event log (last 7 days)
  const ev = n => (events.find(e => e.Name === n) || {}).Count || 0;
  if (ev('Microsoft-Windows-WHEA-Logger')) add('bad', `Hardware errors logged (${ev('Microsoft-Windows-WHEA-Logger')} in 7 days)`, 'Windows recorded hardware faults (CPU, RAM, GPU or drive).', 'Test RAM and CPU here, update drivers, check overclock settings.', 'ramtest');
  const diskErr = ev('disk') + ev('Ntfs') + ev('volmgr');
  if (diskErr) add('warn', `Disk errors logged (${diskErr} in 7 days)`, 'Windows logged problems reading or writing a drive.', 'Back up files; run "chkdsk" on the drive.');
  if (ev('Microsoft-Windows-Kernel-Power')) add('warn', `Unexpected shutdowns (${ev('Microsoft-Windows-Kernel-Power')} in 7 days)`, 'The PC lost power or crashed.', 'Check the power supply, heat, and run the CPU test.', 'cputest');
  if (ev('Display')) add('warn', `Graphics driver crashed ${ev('Display')} time(s) in 7 days`, 'The display driver stopped and recovered.', 'Update or reinstall the GPU driver.', 'gpudriver');

  // Driver age
  for (const d of drivers) {
    const age = d.Date ? (now - Date.parse(d.Date)) / 86400e3 : null;
    if (age != null && age > 365) add('warn', `${d.Name}: driver is ${Math.floor(age / 30)} months old`, 'Newer drivers often fix game bugs and speed.', 'Update from the GPU maker website.', 'gpudriver');
  }
  return f.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}

function summarizeCpuTest(res) {
  const out = []; let level = 'ok';
  const up = l => { if ({ bad: 0, warn: 1, ok: 2 }[l] < { bad: 0, warn: 1, ok: 2 }[level]) level = l; };
  const s = res.samples || [];
  const avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  if (s.length >= 12) {
    const first = avg(s.slice(0, 5).map(x => x.ops)), last = avg(s.slice(-5).map(x => x.ops));
    const drop = first > 0 ? (first - last) / first * 100 : 0;
    res.dropPct = Math.round(drop);
    if (drop >= 30) { up('bad'); out.push(`Speed fell ${Math.round(drop)}% during the test. The CPU is throttling badly.`); }
    else if (drop >= 15) { up('warn'); out.push(`Speed fell ${Math.round(drop)}% during the test. The CPU is slowing down from heat or power limits.`); }
    else out.push('Speed stayed steady. No throttling seen.');
  }
  if (res.stoppedForHeat) { up('bad'); out.push('Test stopped early because it got too hot.'); }
  if (res.maxCpuTemp != null) {
    if (res.maxCpuTemp >= 95) { up('bad'); out.push(`Peak CPU temperature ${res.maxCpuTemp}°C is too high.`); }
    else if (res.maxCpuTemp >= 85) { up('warn'); out.push(`Peak CPU temperature ${res.maxCpuTemp}°C is high. Check cooling.`); }
    else out.push(`Peak CPU temperature ${res.maxCpuTemp}°C is fine.`);
  } else out.push('No CPU temperature sensor, so heat could not be checked.');
  out.push(`Score: ${res.mops} million operations per second (compare before and after changes).`);
  return { level, lines: out };
}

module.exports = { buildFindings, summarizeCpuTest };

'use strict';
// Safe cleaner: only touches a fixed allowlist of junk locations plus installers the user ticks in Downloads.
const fsp = require('fs/promises');
const nodePath = require('path');

const HOUR = 3600e3;
const MAX_FILES = 300000;
const INSTALLER_EXT = new Set(['.exe', '.msi', '.msix', '.msixbundle', '.appx', '.iso']);

function createCleaner({ env, P = nodePath.win32, sys = {}, now = () => Date.now() }) {
  const ci = P === nodePath.win32;
  const key = p => { const r = P.resolve(p); return ci ? r.toLowerCase() : r; };
  const isInside = (root, p) => {
    const a = key(root), b = key(p);
    if (a === b) return false;
    const rel = P.relative(a, b);
    return !!rel && !rel.startsWith('..') && !P.isAbsolute(rel);
  };
  const J = P.join;
  const exists = async p => { try { await fsp.access(p); return true; } catch { return false; } };
  async function subdirs(dir, test) {
    try {
      return (await fsp.readdir(dir, { withFileTypes: true }))
        .filter(e => e.isDirectory() && test(e.name)).map(e => J(dir, e.name));
    } catch { return []; }
  }
  const isDriveRoot = r => P.parse(P.resolve(r)).root === P.resolve(r);

  function categories() {
    const L = env.localAppData, W = env.systemRoot, PD = env.programData;
    const chromium = async rel => {
      const profs = await subdirs(J(L, ...rel, 'User Data'), n => n === 'Default' || /^Profile \d+$/.test(n));
      return profs.flatMap(p => ['Cache', 'Code Cache', 'GPUCache'].map(c => J(p, c)));
    };
    return [
      { id: 'userTemp', label: 'Temporary files (your account)', desc: 'Leftovers from apps and installers.',
        on: true, minAge: HOUR, roots: async () => [env.temp] },
      { id: 'winTemp', label: 'Windows temporary files', desc: 'Best results when run as administrator.',
        on: true, minAge: HOUR, admin: true, roots: async () => [J(W, 'Temp')] },
      { id: 'wuCache', label: 'Windows Update downloads', desc: 'Old update files. Windows downloads again if needed.',
        on: true, minAge: HOUR, admin: true, roots: async () => [J(W, 'SoftwareDistribution', 'Download')] },
      { id: 'crash', label: 'Crash dumps and error reports', desc: 'Old crash data that only helps debugging.',
        on: true, minAge: 0, roots: async () => [J(L, 'CrashDumps'), J(W, 'Minidump'),
          J(PD, 'Microsoft', 'Windows', 'WER', 'ReportArchive'), J(PD, 'Microsoft', 'Windows', 'WER', 'ReportQueue')] },
      { id: 'browser', label: 'Browser caches (Chrome, Edge, Brave, Firefox)',
        desc: 'Saved pages and images. Logins and history are kept. Close browsers first.',
        on: true, minAge: 0, roots: async () => [
          ...await chromium(['Google', 'Chrome']), ...await chromium(['Microsoft', 'Edge']),
          ...await chromium(['BraveSoftware', 'Brave-Browser']),
          ...(await subdirs(J(L, 'Mozilla', 'Firefox', 'Profiles'), () => true)).map(p => J(p, 'cache2'))] },
      { id: 'logs', label: 'Epic and Steam log files', desc: 'Only log files. Games and logins are not touched.',
        on: true, minAge: HOUR, roots: async () => [J(L, 'EpicGamesLauncher', 'Saved', 'Logs'), J(env.steamDir, 'logs')] },
      { id: 'shader', label: 'GPU shader caches', desc: 'Games rebuild these. The next launch may stutter once.',
        on: false, minAge: 0, roots: async () => [J(L, 'D3DSCache'), J(L, 'NVIDIA', 'DXCache'), J(L, 'NVIDIA', 'GLCache'), J(L, 'AMD', 'DxCache')] },
      { id: 'recycle', label: 'Recycle Bin', desc: 'Empties it for good. Size not shown.',
        on: false, special: true, roots: async () => [] }
    ];
  }

  async function resolvedRoots(c) {
    const out = [];
    for (const r of await c.roots()) if (r && P.isAbsolute(r) && !isDriveRoot(r) && await exists(r)) out.push(r); // never a relative path
    return out;
  }

  async function walk(dir, onFile, state, onDirDone) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
    catch (e) { state.errors.push(e.code); return; }
    for (const ent of entries) {
      if (state.count > MAX_FILES) return;
      const full = J(dir, ent.name);
      if (ent.isSymbolicLink()) continue;           // never follow links or junctions
      if (ent.isDirectory()) { await walk(full, onFile, state, onDirDone); if (onDirDone) await onDirDone(full); }
      else if (ent.isFile()) { state.count++; await onFile(full); }
    }
  }

  async function rmFile(f) {
    try { await fsp.unlink(f); }
    catch (e) {
      if (e.code === 'EPERM' || e.code === 'EACCES') { await fsp.chmod(f, 0o666); await fsp.unlink(f); return; } // clears read-only
      throw e;
    }
  }

  async function scan() {
    const cats = [];
    for (const c of categories()) {
      if (c.special) { cats.push({ id: c.id, label: c.label, desc: c.desc, on: c.on, bytes: null, files: null }); continue; }
      let bytes = 0, files = 0, denied = false;
      for (const r of await resolvedRoots(c)) {
        const st = { count: 0, errors: [] };
        await walk(r, async f => {
          try { const s = await fsp.lstat(f); if (now() - s.mtimeMs < c.minAge) return; bytes += s.size; files++; } catch {}
        }, st);
        if (st.errors.some(e => e === 'EACCES' || e === 'EPERM')) denied = true;
      }
      cats.push({ id: c.id, label: c.label, desc: c.desc, on: c.on, bytes, files, denied: denied && !!c.admin });
    }
    return { cats, installers: await scanInstallers() };
  }

  async function scanInstallers() {
    const out = [];
    try {
      for (const ent of await fsp.readdir(env.downloads, { withFileTypes: true })) {
        if (!ent.isFile() || !INSTALLER_EXT.has(P.extname(ent.name).toLowerCase())) continue;
        const full = J(env.downloads, ent.name);
        try { const s = await fsp.lstat(full); out.push({ path: full, name: ent.name, bytes: s.size, ageDays: Math.floor((now() - s.mtimeMs) / 86400e3) }); } catch {}
      }
    } catch {}
    return out.sort((a, b) => b.bytes - a.bytes).slice(0, 200);
  }

  let lastSkipped = [];

  async function clean({ ids = [], installers = [] }) {
    let freed = 0, deleted = 0, recycle = false;
    const skipped = [];
    for (const c of categories()) {
      if (!ids.includes(c.id)) continue;
      if (c.special) { if (c.id === 'recycle' && sys.emptyRecycle) { await sys.emptyRecycle(); recycle = true; } continue; }
      for (const r of await resolvedRoots(c)) {
        const st = { count: 0, errors: [] };
        const touched = new Set(); // folders we emptied ourselves
        await walk(r, async f => {
          if (!isInside(r, f)) return;
          try {
            const s = await fsp.lstat(f);
            if (!s.isFile() || now() - s.mtimeMs < c.minAge) return;
            await rmFile(f); freed += s.size; deleted++; touched.add(P.dirname(f));
          } catch (e) { if (e.code !== 'ENOENT') skipped.push({ path: f, code: e.code || 'ERR' }); }
        }, st, async d => {
          try {
            if (!touched.has(d)) { const s = await fsp.lstat(d); if (now() - s.mtimeMs < c.minAge) return; }
            await fsp.rmdir(d); touched.add(P.dirname(d)); // rmdir only works on empty folders
          } catch {}
        });
      }
    }
    for (const p of installers) {
      try {
        if (key(P.dirname(p)) !== key(env.downloads) || !INSTALLER_EXT.has(P.extname(p).toLowerCase())) { skipped.push({ path: p, code: 'REFUSED' }); continue; }
        const s = await fsp.lstat(p);
        if (!s.isFile()) continue;
        await rmFile(p); freed += s.size; deleted++;
      } catch (e) { if (e.code !== 'ENOENT') skipped.push({ path: p, code: e.code || 'ERR' }); }
    }
    lastSkipped = skipped.filter(s => s.code !== 'REFUSED');
    return { freed, deleted, recycle, skippedCount: lastSkipped.length };
  }

  async function allowed(p) {
    if (INSTALLER_EXT.has(P.extname(p).toLowerCase()) && key(P.dirname(p)) === key(env.downloads)) return true;
    for (const c of categories()) {
      if (c.special) continue;
      for (const r of await resolvedRoots(c)) if (isInside(r, p)) return true;
    }
    return false;
  }

  // Only retries files that a normal clean could not delete. Never accepts paths from outside.
  async function force({ isAdmin }) {
    if (!isAdmin) return { ok: false, msg: 'Relaunch as administrator first.' };
    let freed = 0, deleted = 0; const pending = []; let refused = 0;
    for (const { path: p } of lastSkipped) {
      if (!(await allowed(p))) { refused++; continue; }
      let s; try { s = await fsp.lstat(p); } catch { continue; }
      if (!s.isFile()) continue;
      try { await rmFile(p); freed += s.size; deleted++; continue; } catch {}
      if (sys.takeown) { await sys.takeown(p); await sys.grant(p); }
      try { await rmFile(p); freed += s.size; deleted++; }
      catch { pending.push(p); }
    }
    let rebootPending = 0;
    if (pending.length && sys.scheduleDelete) rebootPending = await sys.scheduleDelete(pending);
    lastSkipped = [];
    return { ok: true, freed, deleted, rebootPending, refused };
  }

  return { scan, clean, force, isInside, allowed, getSkipped: () => lastSkipped };
}

module.exports = { createCleaner };

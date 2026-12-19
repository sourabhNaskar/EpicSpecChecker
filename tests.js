'use strict';
// CPU stress, disk speed and RAM tests. Pure Node, no Electron needed.
const os = require('os');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');

const WORKER = `
const { parentPort, workerData } = require('worker_threads');
let x = 1.0001, n = 0, last = Date.now();
const end = Date.now() + workerData.ms;
while (Date.now() < end) {
  for (let i = 0; i < 200000; i++) x = Math.sin(x) * Math.cos(x) + Math.sqrt(x * x + 1);
  n += 200000;
  const t = Date.now();
  if (t - last >= 250) { parentPort.postMessage(n); n = 0; last = t; }
}
parentPort.postMessage(n);
`;

// onTick(secondIndex, opsPerSecond) is called once a second; return true from shouldStop() to end early.
async function cpuStress({ seconds, onTick = async () => {}, shouldStop = () => false, threads = os.cpus().length }) {
  threads = Math.max(1, Math.min(threads, 32));
  let opsThisSecond = 0, total = 0;
  const workers = [];
  for (let i = 0; i < threads; i++) {
    const w = new Worker(WORKER, { eval: true, workerData: { ms: seconds * 1000 + 500 } });
    w.on('message', n => { opsThisSecond += n; total += n; });
    w.on('error', () => {});
    workers.push(w);
  }
  const samples = [];
  let stopped = false;
  for (let t = 1; t <= seconds; t++) {
    await new Promise(r => setTimeout(r, 1000));
    const ops = opsThisSecond / 1e6; opsThisSecond = 0;
    const sample = { t, ops: Math.round(ops * 10) / 10 };
    samples.push(sample);
    await onTick(sample);
    if (shouldStop()) { stopped = true; break; }
  }
  await Promise.all(workers.map(w => w.terminate()));
  const secs = Math.max(1, samples.length);
  return { seconds: secs, threads, samples, stopped, mops: Math.round(total / 1e6 / secs) };
}

async function diskTest({ dir = os.tmpdir(), sizeMB = 512 }) {
  const CH = 8 * 1024 * 1024, chunks = Math.max(1, Math.round(sizeMB * 1024 * 1024 / CH));
  try {
    const st = await fsp.statfs(dir);
    if (st.bavail * st.bsize < (chunks * CH) + 512 * 1024 * 1024) return { ok: false, msg: 'Not enough free space for the disk test.' };
  } catch {}
  const file = path.join(dir, `ec-disktest-${process.pid}.bin`);
  const buf = crypto.randomBytes(CH);
  try {
    let fh = await fsp.open(file, 'w');
    let t0 = process.hrtime.bigint();
    for (let i = 0; i < chunks; i++) await fh.write(buf, 0, CH);
    await fh.sync(); await fh.close();
    const wSec = Number(process.hrtime.bigint() - t0) / 1e9;
    fh = await fsp.open(file, 'r'); const rb = Buffer.allocUnsafe(CH);
    t0 = process.hrtime.bigint();
    for (let i = 0; i < chunks; i++) await fh.read(rb, 0, CH, i * CH);
    await fh.close();
    const rSec = Number(process.hrtime.bigint() - t0) / 1e9;
    const mb = chunks * CH / 1048576;
    return { ok: true, sizeMB: Math.round(mb), writeMBs: Math.round(mb / wSec), readMBs: Math.round(mb / rSec) };
  } finally { await fsp.unlink(file).catch(() => {}); }
}

async function ramTest({ mb = 1024 }) {
  const safeMB = Math.max(64, Math.min(mb, Math.floor(os.freemem() / 1048576 * 0.25), 2048));
  const words = safeMB * 1048576 / 4, patterns = [0xAAAAAAAA, 0x55555555, 0xFFFFFFFF, 0x00000000];
  const arr = new Uint32Array(words);
  let errors = 0; const t0 = Date.now();
  for (const p of patterns) {
    arr.fill(p);
    for (let i = 0; i < words; i++) if (arr[i] !== p) errors++;
    await new Promise(r => setImmediate(r));
  }
  for (let i = 0; i < words; i++) arr[i] = i ^ 0x9E3779B9;       // address-based pattern
  for (let i = 0; i < words; i++) if (arr[i] !== ((i ^ 0x9E3779B9) >>> 0)) errors++;
  return { testedMB: safeMB, errors, seconds: Math.round((Date.now() - t0) / 100) / 10 };
}

module.exports = { cpuStress, diskTest, ramTest };

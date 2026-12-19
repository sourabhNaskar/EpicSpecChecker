'use strict';
// Outdated-app list (winget) + GPU driver helper. Parsers are pure so they can be tested.

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

function cleanLines(text) {
  return String(text || '').split(/\r?\n/)
    .map(l => l.split('\r').pop().replace(/[\u0008]/g, ''))
    .filter(l => !/^[\s\-\\|/]*$/.test(l) || l.trim() === '' );
}

// Reads the table "winget upgrade" prints, using the header column positions.
function parseWingetUpgrade(text) {
  const lines = cleanLines(text);
  const h = lines.findIndex(l => /\bName\b/.test(l) && /\bId\b/.test(l) && /\bVersion\b/.test(l) && /\bAvailable\b/.test(l));
  if (h < 0) return [];
  const head = lines[h];
  const col = n => head.indexOf(n);
  const cId = col('Id'), cVer = col('Version'), cAv = col('Available'), cSrc = head.indexOf('Source');
  if (cId < 1 || cVer < cId || cAv < cVer) return [];
  const out = [];
  for (let i = h + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { if (out.length) break; else continue; }
    if (/^-{5,}/.test(l.trim())) continue;
    if (/upgrades? available|no installed package|following packages/i.test(l)) break;
    const name = l.slice(0, cId).trim(), id = l.slice(cId, cVer).trim().split(/\s+/)[0] || '';
    const version = l.slice(cVer, cAv).trim(), available = l.slice(cAv, cSrc > cAv ? cSrc : undefined).trim().split(/\s+/)[0] || '';
    if (!name || !ID_RE.test(id) || !version || !available) continue;
    out.push({ name, id, version, available });
  }
  return out;
}

function gpuVendor(name) {
  const n = String(name || '');
  if (/nvidia|geforce|rtx|gtx|quadro/i.test(n)) return 'nvidia';
  if (/amd|radeon|\brx\b/i.test(n)) return 'amd';
  if (/intel|iris|uhd|arc\b/i.test(n)) return 'intel';
  return 'other';
}
const GPU_LINK = { nvidia: 'gpu-nvidia', amd: 'gpu-amd', intel: 'gpu-intel', other: 'gpu-nvidia' };

const LINKS = {
  winupdate: 'ms-settings:windowsupdate',
  winupdateCheck: 'ms-settings:windowsupdate-action',
  storage: 'ms-settings:storagesense',
  startup: 'ms-settings:startupapps',
  appinstaller: 'ms-windows-store://pdp/?productid=9NBLGGH4NNS1',
  lhm: 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases',
  'gpu-nvidia': 'https://www.nvidia.com/Download/index.aspx',
  'gpu-amd': 'https://www.amd.com/en/support/download/drivers.html',
  'gpu-intel': 'https://www.intel.com/content/www/us/en/download-center/home.html'
};

module.exports = { parseWingetUpgrade, gpuVendor, GPU_LINK, LINKS, ID_RE };

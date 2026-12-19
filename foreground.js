'use strict';
// Reads the focused window (title + program path) with one long-running PowerShell helper. No native add-ons.
const SCRIPT = `$src = @'
using System; using System.Runtime.InteropServices; using System.Text;
public class FG {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
}
'@
Add-Type -TypeDefinition $src
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$lastId = -1; $lastPath = ''
while ($true) {
  $h = [FG]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][FG]::GetWindowText($h, $sb, 512)
  $procId = 0
  [void][FG]::GetWindowThreadProcessId($h, [ref]$procId)
  if ($procId -ne $lastId) {
    $lastPath = ''
    try { $lastPath = (Get-Process -Id $procId -ErrorAction Stop).Path } catch {}
    $lastId = $procId
  }
  [Console]::Out.WriteLine((@{ pid = $procId; title = $sb.ToString(); path = $lastPath } | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 1500
}
`;

function parseLine(line) {
  try {
    const j = JSON.parse(line);
    if (!j || typeof j !== 'object') return null;
    const p = j.path || '';
    return { title: String(j.title || ''), owner: { path: p, name: p, processId: Number.isInteger(j.pid) ? j.pid : null } };
  } catch { return null; }
}

function createForeground({ spawn, fs, scriptPath, onStatus = () => {} }) {
  let child = null, buf = '', latest = null, lastAt = 0, stopped = false, restarts = 0;
  function start() {
    if (child || stopped) return;
    try { fs.writeFileSync(scriptPath, SCRIPT, 'utf8'); } catch (e) { onStatus('Window detection unavailable: ' + e.message); return; }
    child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const w = parseLine(buf.slice(0, i).trim()); buf = buf.slice(i + 1);
        if (w) { latest = w; lastAt = Date.now(); restarts = 0; }
      }
    });
    child.on('error', e => { child = null; onStatus('Window detection unavailable: ' + e.message); });
    child.on('exit', () => {
      child = null;
      if (!stopped && restarts++ < 3) setTimeout(start, 3000);
      else if (!stopped) onStatus('Window detection unavailable: helper stopped');
    });
  }
  return {
    start,
    latest: () => (latest && Date.now() - lastAt < 8000 ? latest : null),
    stop() { stopped = true; if (child) { try { child.kill(); } catch {} child = null; } }
  };
}

module.exports = { createForeground, parseLine, SCRIPT };

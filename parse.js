// Pulls a game name out of a window title. Pure functions, no Electron needed.
const BROWSER_EXE = /^(chrome|msedge|firefox|brave|opera|opera_gx|vivaldi|arc|iexplore|waterfox|librewolf|chromium|zen)(\.exe)?$/i;
const BROWSER_SUFFIX = /\s+[-–—]\s+(Google Chrome|Microsoft.? Edge|Mozilla Firefox|Brave|Opera|Vivaldi)(\s+.*)?$/i;

function norm(s) {
  return String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function extractGameName(rawTitle, proc = '') {
  let t = String(rawTitle || '').trim();
  if (!t) return null;
  const hadSuffix = BROWSER_SUFFIX.test(t);
  t = t.replace(BROWSER_SUFFIX, '').trim();
  if (!hadSuffix && !BROWSER_EXE.test(String(proc).split(/[\\/]/).pop())) return null; // not a browser window

  // Epic Games Store page
  if (/Epic Games Store/i.test(t)) {
    t = t.replace(/\s*[-|–—]\s*Epic Games Store.*$/i, '')
         .replace(/\s*\|\s*Download and Buy Today.*$/i, '')
         .replace(/^Buy\s+/i, '').trim();
    return t.length >= 2 && !/^Epic Games Store$/i.test(t) ? t : null;
  }
  // Steam Store page
  if (/\son Steam$/i.test(t)) {
    t = t.replace(/\s+on Steam$/i, '').replace(/^Save \d+% on /i, '').trim();
    return t.length >= 2 ? t : null;
  }
  // Search engines: only when the query is clearly about requirements
  let q = null, m;
  if ((m = t.match(/^(.*?)\s+[-–—]\s+(Google Search|Bing|Search)$/i))) q = m[1];
  else if ((m = t.match(/^(.*?)\s+at DuckDuckGo$/i))) q = m[1];
  if (q && /requirements|can i run|\bspecs\b/i.test(q)) {
    q = q.replace(/can i run|system requirements|pc requirements|minimum|recommended|requirements|\bspecs?\b|\bpc\b|\bgame\b|\bfor\b|\?/gi, ' ')
         .replace(/\s+/g, ' ').trim();
    return q.length >= 3 ? q : null;
  }
  return null;
}

// Pick the Epic search result that really matches the detected name (avoids false hits).
function pickMatch(results, name) {
  const n = norm(name);
  if (!n) return null;
  let hit = results.find(r => norm(r.title) === n);
  if (!hit && n.length >= 4) hit = results.find(r => norm(r.title).startsWith(n + ' '));
  return hit || null;
}

// Reads one Steam client page (from its local debug list) and returns a game name, or null.
function steamNameFromPage(page) {
  const title = String((page && page.title) || '');
  let u;
  try { u = new URL(String((page && page.url) || '')); } catch { return null; }
  if (!/^store\.steampowered\.com$/i.test(u.hostname)) return null;
  if (u.pathname.startsWith('/search')) {
    const term = (u.searchParams.get('term') || '').trim();
    return term.length >= 3 ? term : null;
  }
  const m = u.pathname.match(/^\/app\/\d+\/([^/]*)/);
  if (!m) return null;
  if (/\son Steam$/i.test(title)) {
    const t = title.replace(/\s+on Steam$/i, '').replace(/^Save \d+% on /i, '').trim();
    if (t.length >= 2) return t;
  }
  try { const slug = decodeURIComponent(m[1]).replace(/_/g, ' ').trim(); return slug.length >= 2 ? slug : null; }
  catch { return null; }
}

module.exports = { extractGameName, pickMatch, norm, steamNameFromPage };

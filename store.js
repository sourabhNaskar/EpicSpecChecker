'use strict';
// Game search + requirements from Epic (first) and Steam (fallback).
// Ids look like "epic:cyberpunk-2077" or "steam:1091500". An id with no prefix is treated as Epic.

const ENT = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ', reg: '', trade: '' };
const decode = s => String(s || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m));

// Steam gives requirements as HTML: <ul><li><strong>OS *:</strong> Windows 10</li>...
function steamHtmlToPairs(html) {
  const pairs = [];
  const text = String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/li>/gi, '\n').replace(/<li[^>]*>/gi, '\n');
  for (const line of text.split('\n')) {
    const t = decode(line.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    const m = t.match(/^([A-Za-z][A-Za-z0-9 ./+*()-]{1,30}?)\s*\*?\s*:\s*(.+)$/);
    if (m) pairs.push([m[1].replace(/[\s*]+$/, ''), m[2].trim()]);
  }
  return pairs;
}

function steamDetails(pc) {
  const min = steamHtmlToPairs(pc && pc.minimum), rec = steamHtmlToPairs(pc && pc.recommended);
  const titles = [];
  for (const [k] of [...min, ...rec]) if (!titles.includes(k)) titles.push(k);
  const get = (list, k) => (list.find(p => p[0] === k) || [])[1] || '';
  return titles.map(k => ({ title: k, minimum: get(min, k), recommended: get(rec, k) }));
}

function pickSlug(e) {
  const c = [];
  (e.offerMappings || []).filter(m => m.pageType === 'productHome').forEach(m => c.push(m.pageSlug));
  (e.catalogNs && e.catalogNs.mappings || []).forEach(m => c.push(m.pageSlug));
  c.push(e.productSlug, e.urlSlug);
  const s = c.find(Boolean);
  return s ? String(s).replace(/\/home$/, '') : null;
}

function parseId(id) {
  const m = String(id || '').match(/^(?:(epic|steam):)?(.+)$/);
  const source = m && m[1] || 'epic', key = m ? m[2] : '';
  if (source === 'steam' ? !/^\d{1,10}$/.test(key) : !/^[a-z0-9-]+$/i.test(key)) return null;
  return { source, key };
}

function storeUrl(id) {
  const p = parseId(id);
  if (!p) return null;
  return p.source === 'steam' ? `https://store.steampowered.com/app/${p.key}` : `https://store.epicgames.com/en-US/p/${p.key}`;
}

const normT = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// 0..1, how close a typed query is to a game title (typo tolerant, also matches the start of long titles)
function similarity(q, title) {
  const a = normT(q), b = normT(title); if (!a || !b) return 0;
  if (a === b) return 1;
  const whole = 1 - lev(a, b) / Math.max(a.length, b.length);
  const head = b.slice(0, a.length + 1), prefix = 1 - lev(a, head) / Math.max(a.length, head.length);
  const aw = a.split(' '), bw = b.split(' ');
  const tok = aw.reduce((sum, w) => sum + Math.max(...bw.map(x => 1 - lev(w, x) / Math.max(w.length, x.length))), 0) / aw.length;
  return Math.max(whole, prefix * 0.95, tok * 0.9);
}
function variants(q) {
  const words = normT(q).split(' ').filter(Boolean), out = [];
  const longest = [...words].sort((x, y) => y.length - x.length)[0] || '';
  if (words.length > 1) out.push(words.map(w => w.length > 5 ? w.slice(0, 5) : w).join(' '));
  if (longest.length > 4) out.push(longest.slice(0, Math.max(4, longest.length - 2)));
  if (longest.length > 3) out.push(longest.slice(0, 3 + (longest.length > 6 ? 1 : 0)));
  return [...new Set(out)].filter(v => v && v !== normT(q)).slice(0, 3);
}

function createStore({ fetchFn, UA, getCountry }) {
  const get = async (url, opts = {}) => {
    const r = await fetchFn(url, { ...opts, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  const hdr = { 'User-Agent': UA, Accept: 'application/json' };

  async function searchEpic(name) {
    const country = getCountry() || 'IN';
    const query = `query($k:String,$c:String!,$l:String){
      Catalog{searchStore(keywords:$k,country:$c,locale:$l,count:12,allowCountries:$c){
        elements{title id productSlug urlSlug
          catalogNs{mappings(pageType:"productHome"){pageSlug}}
          offerMappings{pageSlug pageType}}}}}`;
    const j = await get('https://store.epicgames.com/graphql', {
      method: 'POST', headers: { ...hdr, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { k: name, c: country, l: 'en-US' } })
    });
    const els = (j && j.data && j.data.Catalog && j.data.Catalog.searchStore && j.data.Catalog.searchStore.elements) || [];
    const seen = new Set();
    return els.map(e => ({ title: e.title, slug: 'epic:' + pickSlug(e), source: 'Epic', _ok: !!pickSlug(e) }))
      .filter(x => x._ok && !seen.has(x.slug) && seen.add(x.slug)).map(({ _ok, ...x }) => x);
  }

  async function searchSteam(name) {
    const cc = (getCountry() || 'US').toLowerCase();
    const j = await get(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&l=english&cc=${encodeURIComponent(cc)}`, { headers: hdr });
    return ((j && j.items) || []).filter(i => i && i.id && i.name && (!i.type || i.type === 'app'))
      .slice(0, 10).map(i => ({ title: i.name, slug: 'steam:' + i.id, source: 'Steam' }));
  }

  async function rawSearch(name) {
    const [e, s2] = await Promise.allSettled([searchEpic(name), searchSteam(name)]);
    return { e, s: s2 };
  }
  const merge = (lists) => {
    const items = [], seen = new Set();
    for (const x of lists.flat()) { const k = normT(x.title); if (seen.has(k)) continue; seen.add(k); items.push(x); }
    return items;
  };

  // Returns { items, notes, suggestion }. Fails only when nothing could be searched at all.
  // If the words look misspelled, it also tries shorter/looser searches and ranks by closeness.
  async function search(name) {
    const { e, s: st } = await rawSearch(name);
    const notes = [];
    if (e.status === 'rejected') notes.push(`Epic search failed (${e.reason && e.reason.message || e.reason})`);
    if (st.status === 'rejected') notes.push(`Steam search failed (${st.reason && st.reason.message || st.reason})`);
    if (e.status === 'rejected' && st.status === 'rejected') {
      throw new Error(notes.join('. ') + '. Check your internet connection, or paste a store link below.');
    }
    let items = merge([e.value || [], st.value || []]);
    const best = () => Math.max(0, ...items.map(x => similarity(name, x.title)));
    let fuzzy = false;
    if (!items.length || best() < 0.75) {
      const extra = await Promise.all(variants(name).map(v => rawSearch(v)));
      const more = extra.map(r => [...(r.e.value || []), ...(r.s.value || [])]);
      const merged = merge([items, ...more]);
      if (merged.length > items.length) { items = merged; fuzzy = true; }
    }
    if (fuzzy || (items.length && best() < 0.75)) {
      items = items.map(x => ({ x, sc: similarity(name, x.title) })).sort((a, b) => b.sc - a.sc).map(o => o.x);
    }
    const top = items[0];
    const sc = top ? similarity(name, top.title) : 0;
    const squash = t => normT(t).replace(/ /g, '');
    const suggestion = top && squash(top.title) !== squash(name) && sc >= 0.5 && (fuzzy || sc < 0.9) ? top : null;
    return { items: items.slice(0, 12), notes, suggestion };
  }

  async function epicRequirements(slug) {
    const j = await get(`https://store-content.ak.epicgames.com/api/en-US/content/products/${encodeURIComponent(slug)}`, { headers: hdr });
    const pages = Array.isArray(j.pages) ? j.pages : [j];
    let systems = null;
    for (const p of pages) {
      const s = p && p.data && p.data.requirements && p.data.requirements.systems;
      if (Array.isArray(s) && s.length) { systems = s; break; }
    }
    const title = j.productName || (pages[0] && pages[0].productName) || slug;
    if (!systems) return { title, details: [] };
    const w = systems.find(s => /windows/i.test(s.systemType || '')) || systems[0];
    return { title, details: (w.details || []).filter(d => d && d.title) };
  }

  async function steamRequirements(appid) {
    const j = await get(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic,pc_requirements&l=english`, { headers: hdr });
    const d = j && j[appid] && j[appid].success && j[appid].data;
    if (!d) throw new Error('Steam has no data for this game');
    return { title: d.name || '', details: steamDetails(d.pc_requirements) };
  }

  // Epic first; if Epic has no requirements (or fails), look the game up on Steam.
  async function requirements(id, titleHint) {
    const p = parseId(id);
    if (!p) throw new Error('That game id is not valid.');
    let first = null, firstErr = null;
    try { first = p.source === 'steam' ? await steamRequirements(p.key) : await epicRequirements(p.key); }
    catch (e) { firstErr = e; }
    if (first && first.details.length) return { id: `${p.source}:${p.key}`, title: first.title || titleHint || p.key, source: p.source, details: first.details };

    const name = (first && first.title) || titleHint || '';
    if (p.source === 'epic' && name) {
      try {
        const hits = (await searchSteam(name)).filter(h => h.title.toLowerCase() === name.toLowerCase());
        const hit = hits[0] || null;
        if (hit) {
          const st = await steamRequirements(hit.slug.slice(6));
          if (st.details.length) return { id: hit.slug, title: first && first.title || name, source: 'steam', details: st.details, note: 'Epic had no requirements, so these come from Steam.' };
        }
      } catch { /* fall through */ }
    }
    if (firstErr) throw new Error(`Could not load game data (${firstErr.message}). Try another result or paste a store link.`);
    return { id: `${p.source}:${p.key}`, title: first.title || titleHint || p.key, source: p.source, details: [] };
  }

  return { search, requirements, searchEpic, searchSteam };
}

module.exports = { similarity, variants, createStore, steamHtmlToPairs, steamDetails, parseId, storeUrl, decode };

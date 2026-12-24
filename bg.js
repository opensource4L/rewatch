import { search, details, byId, norm } from './db.js';
const local = chrome.storage.local, session = chrome.storage.session;
const load = () => local.get({ sites: [], library: {}, alias: {}, tmdbKey: '' });
let chain = Promise.resolve();
const queue = f => (chain = chain.then(f).catch(console.error));

const sync = () => queue(async () => {
  const { sites } = await load(), matches = [];
  for (const s of sites) {
    const m = `*://*.${s.host}/*`;
    if (await chrome.permissions.contains({ origins: [m] })) matches.push(m);
  }
  await chrome.scripting.unregisterContentScripts();
  if (matches.length) await chrome.scripting.registerContentScripts([{ id: 't', matches, js: ['content.js'], allFrames: true, matchOriginAsFallback: true }]);
});
chrome.runtime.onInstalled.addListener(sync);
chrome.permissions.onAdded.addListener(sync);
chrome.storage.onChanged.addListener(c => c.sites && sync());

function parse(page) {
  const raw = [page.title, page.og, page.h1].filter(Boolean), url = decodeURIComponent(page.url);
  const all = raw.join(' | ') + ' | ' + url.replace(/[-_/]+/g, ' ');
  const se = all.match(/\bS(\d{1,2})\s*[:.]?\s*E(\d{1,4})\b/i);
  const season = +(se?.[1] || all.match(/\bseason\W*(\d{1,2})\b/i)?.[1] || 0) || null;
  const episode = +(se?.[2] || all.match(/\b(?:episode|ep)\W*(\d{1,4})\b/i)?.[1] || url.match(/[?&](?:ep|e|episode)=(\d+)/i)?.[1] || 0) || null;
  const clean = s => s.replace(/^\s*(watch|stream)\s+/i, '').split(/\s[|–—-]\s|\s*\|\s*/)[0]
    .split(/\bS\d{1,2}\s*[:.]?\s*E\d+|\bseason\s*\d|\b(episode|ep\.?)\s*\d/i)[0]
    .replace(/\b(online|free|full movie|english (sub|dub)(bed)?|subbed|dubbed|hd|streaming)\b.*$/i, '')
    .replace(/\(\d{4}\)|[\s:,-]+$/g, '').trim();
  const slug = new URL(page.url).pathname.split('/').filter(p => /[a-z]+-[a-z]+/i.test(p)).pop()?.replace(/-\d{4,}$/, '').replace(/-/g, ' ');
  const names = [...new Set([...raw, slug || ''].map(clean).filter(n => n.length > 1))];
  const t = url.match(/tmdb-(movie|tv)-(\d+)-([a-z0-9-]+)/i);
  if (t) names.unshift(t[3].replace(/-/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()));
  const tmdb = t && { type: t[1].toLowerCase(), id: t[2] };
  const brand = new URL(page.url).hostname.replace(/^www\./, '').split('.')[0];
  return { tmdb, names: names.filter(n => !/^tmdb /i.test(n)).filter(n => !norm(n).replace(/ /g, '').includes(brand)), season, episode, anime: /anime|\bsub\b|\bdub/i.test(all) };
}

async function track(msg, tab) {
  const data = await load(), { library, alias, sites, tmdbKey } = data;
  const host = new URL(tab.url).hostname;
  const site = sites.find(s => !s.player && (host === s.host || host.endsWith('.' + s.host)));
  if (!site) return;
  const saved = (await session.get('p' + tab.id))['p' + tab.id];
  const page = saved?.page.url === tab.url ? saved.page : { title: tab.title, url: tab.url };
  const p = parse(page);
  if (!p.names.length) return;
  const key = norm(p.names[0]) + (p.season > 1 ? ' s' + p.season : '');
  let id = alias[key];
  if (!library[id]) {
    let best;
    try {
      if (p.tmdb && tmdbKey) best = await byId(p.tmdb.type, p.tmdb.id, tmdbKey);
      if (!best) for (const name of p.names.slice(0, 3)) {
        const [r] = await search(name, { tmdbKey, anime: p.anime, movie: !p.episode, season: p.season });
        if (r && r.score >= .75) { best = r; break; }
      }
    } catch {}
    const m = best ? { ...await details(best, tmdbKey), matched: true }
      : { id: 'raw:' + key, title: p.names[0], type: 'unknown', matched: false };
    id = alias[key] = m.id;
    library[id] ||= { ...m, added: Date.now(), watched: {} };
  }
  const item = library[id], ep = p.episode ? `S${p.season || 1}E${p.episode}` : 'movie';
  const prog = { time: msg.time, duration: msg.duration, done: msg.time / msg.duration > .9, at: Date.now() };
  item.watched[ep] = prog;
  item.last = { ...prog, url: tab.url, ep, site: site.host };
  await local.set({ library, alias });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tab = sender.tab;
  if (msg.type === 'open') {
    chrome.tabs.create({ url: msg.url }).then(t => session.set({ ['r' + t.id]: { time: msg.time, until: Date.now() + 180000 } }));
  } else if (!tab?.url) return;
  else if (msg.type === 'page') {
    session.set({ ['p' + tab.id]: { page: msg.page, frames: msg.frames } }).then(() => reply());
    return true;
  } else if (msg.type === 'resume') {
    const k = 'r' + tab.id;
    session.get(k).then(async o => { if (o[k]) await session.remove(k); reply(o[k]?.until > Date.now() ? o[k] : null); });
    return true;
  } else if (msg.type === 'progress') { session.set({ ['v' + tab.id]: tab.url }); queue(() => track(msg, tab)); }
});

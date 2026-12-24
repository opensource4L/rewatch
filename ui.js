import { search, details, byId } from './db.js';
const $ = s => document.querySelector(s), local = chrome.storage.local;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clock = s => new Date(s * 1000).toISOString().slice(s >= 3600 ? 11 : 14, 19);
const load = () => local.get({ sites: [], library: {}, alias: {}, tmdbKey: '' });
const dash = !!$('#gallery');
let data, fixing = location.hash.slice(1);
const box = $('#box');
if (box) { box.open = localStorage.box !== 'closed'; box.ontoggle = () => localStorage.box = box.open ? '' : 'closed'; }

async function addSite(text, player = false) {
  let host;
  try { host = new URL(text.includes('://') ? text : 'https://' + text).hostname.replace(/^www\./, ''); } catch {}
  if (!host?.includes('.')) return alert('Paste a full link, like https://example.com');
  if (!data.sites.some(s => s.host === host)) data.sites.push({ host, player });
  local.set({ sites: data.sites });
  if (await chrome.permissions.request({ origins: [`*://*.${host}/*`] })) $('#note').textContent = 'Added. Reload any open tabs from that site.';
}

const card = m => `<article data-id="${esc(m.id)}">
  <button class="cover" data-act="play" aria-label="Play ${esc(m.title)}">${m.cover ? `<img src="${esc(m.cover)}" alt="">` : '<span class="blank">No cover</span>'}<span class="play" aria-hidden="true">▶</span></button>
  <div class="info"><h3>${esc(m.title)}</h3>
  <p>${m.last.ep === 'movie' ? '' : m.last.ep.replace(/^S(\d+)E(\d+)$/, 'S$1, E$2') + '<br>'}${clock(m.last.time)}/${clock(m.last.duration)}</p>
  <progress max="${m.last.duration}" value="${m.last.time}"></progress>
  ${m.matched ? '' : '<button data-act="fix">Fix match</button>'}
  ${dash ? `${m.matched ? '<button data-act="fix">Change match</button>' : ''}<button data-act="ep">Set episode</button><button data-act="del">Delete</button>
  <details><summary>History (${Object.keys(m.watched).length}${m.episodes > 1 ? ' of ' + m.episodes : ''})${m.seasons > 1 ? `, ${m.seasons} seasons` : ''}</summary>
  ${Object.entries(m.watched).map(([k, w]) => `<p>${k}: ${w.done ? 'finished' : clock(w.time)}</p>`).join('')}</details>` : ''}
  </div>
</article>`;

async function render() {
  data = await load();
  let items = Object.values(data.library);
  const sort = $('#sort')?.value || 'recent', type = $('#type')?.value;
  const len = m => (m.runtime || (m.last.duration / 60)) * (m.episodes || 1);
  const by = { recent: (a, b) => b.last.at - a.last.at, newest: (a, b) => (b.year || 0) - (a.year || 0),
    oldest: (a, b) => (a.year || 9999) - (b.year || 9999), shortest: (a, b) => len(a) - len(b), longest: (a, b) => len(b) - len(a) };
  items = items.filter(m => !type || m.type === type).sort(by[sort]);
  if (!dash) items = items.slice(0, 3);
  $(dash ? '#gallery' : '#recent').innerHTML = items.map(card).join('') ||
    `<p>${data.sites.length ? 'Nothing tracked yet. Play a video on one of your sites.' : 'Which websites should Rewatch track? Add your first one below.'}</p>`;
  $('#sites').innerHTML = data.sites.map(s => `<li>${esc(s.host)}${s.player ? ' (video player)' : ''} <button data-remove="${esc(s.host)}">Remove</button></li>`).join('');
  if (dash) $('#key').value = data.tmdbKey;
  else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const bare = u => new URL(u).hostname.replace(/^www\./, '');
    const known = h => data.sites.some(s => h === s.host || h.endsWith('.' + s.host));
    let html = '';
    if (tab.url?.startsWith('http') && known(bare(tab.url))) {
      const seen = (await chrome.storage.session.get('v' + tab.id))['v' + tab.id] === tab.url;
      const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id }) || [];
      const hosts = [...new Set(frames.filter(f => f.frameId && f.url.startsWith('http')).map(f => bare(f.url)))]
        .filter(h => !known(h) && !/google|doubleclick|cloudflare|disqus|facebook|twitter/.test(h));
      html = `<p>${seen ? 'Video detected on this page.' : 'No video detected yet. Allow the player if listed, reload the page, then press play.'}</p>`
        + hosts.map(h => `<button data-player="${esc(h)}">Allow video player: ${esc(h)}</button>`).join('');
    }
    $('#players').innerHTML = html;
    $('#here').hidden = !tab.url?.startsWith('http') || known(new URL(tab.url).hostname.replace(/^www\./, ''));
    $('#here').onclick = () => addSite(tab.url);
  }
}

function openFix(id) {
  fixing = id;
  $('#fix').hidden = false;
  $('#q').value = data.library[id].title;
  $('#results').innerHTML = '';
  $('#fix').scrollIntoView();
}
async function fromLink(text) {
  const [, type, num] = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i) || [];
  if (!num) return alert('Paste a TMDB movie or TV link, like https://www.themoviedb.org/movie/1542');
  try {
    if (data.tmdbKey) return await choose(await byId(type.toLowerCase(), num, data.tmdbKey));
    const r = await fetch(`https://www.themoviedb.org/${type.toLowerCase()}/${num}?language=en-US`);
    if (!r.ok) throw Error(r.status);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const meta = p => doc.querySelector(`meta[property="og:${p}"]`)?.content;
    if (!meta('title')) throw Error('No title');
    await choose({ id: type.toLowerCase() + num, tmdb: num, type: type.toLowerCase(), title: meta('title'), names: [],
      cover: meta('image'), year: +doc.title.match(/\((?:TV Series )?(\d{4})/)?.[1] || null });
  } catch {
    alert("Couldn't read that TMDB page. Check the link and try again.");
  }
}
async function choose(m) {
  const full = m && { ...await details(m, data.tmdbKey), matched: true };
  data = await load();
  const old = data.library[fixing], next = full || { ...old, id: 'raw:' + Date.now(), title: $('#q').value, matched: true };
  const prev = data.library[next.id];
  delete data.library[fixing];
  data.library[next.id] = { ...old, ...next, watched: { ...prev?.watched, ...old.watched } };
  for (const k in data.alias) if (data.alias[k] === fixing) data.alias[k] = next.id;
  await local.set({ library: data.library, alias: data.alias });
  $('#fix').hidden = true;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const { act, remove, player, pick } = b.dataset, id = b.closest('article')?.dataset.id, m = data.library[id];
  if (player) addSite(player, true);
  if (remove) { await local.set({ sites: data.sites.filter(s => s.host !== remove) }); chrome.permissions.remove({ origins: [`*://*.${remove}/*`] }); }
  if (act === 'play') chrome.runtime.sendMessage({ type: 'open', url: m.last.url, time: m.last.done ? 0 : m.last.time });
  if (act === 'fix') dash ? openFix(id) : chrome.tabs.create({ url: 'dash.html#' + encodeURIComponent(id) });
  if (act === 'del' && confirm(`Delete ${m.title} and its history?`)) { delete data.library[id]; local.set({ library: data.library }); }
  if (act === 'ep') {
    const v = prompt('Current episode, for example S2E5', m.last.ep)?.toUpperCase();
    if (/^S\d+E\d+$/.test(v)) {
      m.watched[v] = m.watched[m.last.ep]; if (v !== m.last.ep) delete m.watched[m.last.ep];
      m.last.ep = v; local.set({ library: data.library });
    }
  }
  if (pick) choose(window.found[pick]);
  if (b.id === 'link') fromLink($('#tmdblink').value.trim());
  if (b.id === 'keep') choose(null);
  if (b.id === 'go') {
    window.found = await search($('#q').value, { tmdbKey: data.tmdbKey });
    $('#results').innerHTML = found.map((r, i) => `<button data-pick="${i}">${esc(r.title)} (${r.type}, ${r.year || '?'})</button>`).join('') || 'No results. Try another title, or keep your own name.';
  }
  if (b.id === 'add') addSite($('#url').value.trim());
  if (b.id === 'full') chrome.tabs.create({ url: 'dash.html' });
});
document.addEventListener('change', e => {
  if (e.target.id === 'key') local.set({ tmdbKey: e.target.value.trim() });
  if (['sort', 'type'].includes(e.target.id)) render();
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && render());
render().then(() => { const id = decodeURIComponent(fixing); if (dash && data.library[id]) openFix(id); });

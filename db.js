const get = async (u, o) => { const r = await fetch(u, o); if (!r.ok) throw Error(r.status); return r.json(); };
export const norm = s => (s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const score = (a, b) => { const x = new Set(norm(a).split(' ')), y = new Set(norm(b).split(' '));
  return [...x].filter(w => y.has(w)).length / new Set([...x, ...y]).size; };

async function anilist(q) {
  const query = 'query($s:String){Page(perPage:6){media(search:$s,type:ANIME){id title{romaji english} synonyms episodes duration format startDate{year} coverImage{large}}}}';
  const d = await get('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables: { s: q } }) });
  return d.data.Page.media.map(m => ({ id: 'al' + m.id, type: 'anime', title: m.title.english || m.title.romaji,
    names: [m.title.english, m.title.romaji, ...m.synonyms].filter(Boolean), cover: m.coverImage.large,
    year: m.startDate.year, episodes: m.episodes, runtime: m.duration, seasons: 1 }));
}
async function tvmaze(q) {
  const d = await get('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(q));
  return d.slice(0, 6).map(({ show: s }) => ({ id: 'tm' + s.id, type: 'tv', title: s.name, names: [s.name],
    cover: s.image?.medium, year: +s.premiered?.slice(0, 4) || null, runtime: s.averageRuntime }));
}
const tmdbUrl = (p, key, q = '') => `https://api.themoviedb.org/3/${p}?api_key=${key}${q}`;
async function tmdb(q, key) {
  if (!key) return [];
  const d = await get(tmdbUrl('search/multi', key, '&query=' + encodeURIComponent(q)));
  return d.results.filter(r => r.media_type !== 'person').slice(0, 6).map(r => ({ id: r.media_type + r.id, tmdb: r.id,
    type: r.media_type, title: r.name || r.title, names: [r.name, r.title, r.original_name, r.original_title].filter(Boolean),
    cover: r.poster_path && 'https://image.tmdb.org/t/p/w342' + r.poster_path,
    year: +(r.first_air_date || r.release_date || '').slice(0, 4) || null }));
}

export async function search(q, { tmdbKey, anime, movie, season } = {}) {
  const lists = await Promise.allSettled([
    anilist(season > 1 ? `${q} season ${season}` : q), tvmaze(q), tmdb(q, tmdbKey)]);
  return lists.flatMap(l => l.value || []).map(m => ({ ...m,
    score: Math.max(...m.names.map(n => Math.max(score(q, n), season > 1 ? score(`${q} season ${season}`, n) : 0)))
      + (anime && m.type === 'anime' ? .05 : 0) + (movie === (m.type === 'movie') ? .02 : 0) }))
    .sort((a, b) => b.score - a.score);
}

export async function details(m, key) {
  try {
    if (m.id.startsWith('tm') && !m.tmdb) {
      const e = (await get(`https://api.tvmaze.com/shows/${m.id.slice(2)}?embed=episodes`))._embedded.episodes;
      m.episodes = e.length; m.seasons = new Set(e.map(x => x.season)).size;
    } else if (m.tmdb && key) {
      const d = await get(tmdbUrl(`${m.type}/${m.tmdb}`, key));
      m.episodes = d.number_of_episodes || 1; m.seasons = d.number_of_seasons; m.runtime = d.runtime || d.episode_run_time?.[0];
    }
  } catch {}
  const { names, score, ...rest } = m;
  return rest;
}

export async function byId(type, id, key) {
  const d = await get(tmdbUrl(`${type}/${id}`, key));
  return { id: type + id, tmdb: id, type, title: d.title || d.name, names: [],
    cover: d.poster_path && 'https://image.tmdb.org/t/p/w342' + d.poster_path,
    year: +(d.release_date || d.first_air_date || '').slice(0, 4) || null };
}

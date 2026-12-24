(() => {
  const top = window === window.top, done = new WeakMap();
  const send = m => { try { return chrome.runtime.sendMessage(m).catch(() => {}); } catch {} };
  const meta = () => ({ og: document.querySelector('meta[property="og:title"]')?.content,
    h1: document.querySelector('h1')?.innerText.slice(0, 150), title: document.title, url: location.href });
  const videos = r => [...r.querySelectorAll('video'), ...[...r.querySelectorAll('*')].flatMap(e => e.shadowRoot ? videos(e.shadowRoot) : [])];
  async function tick() {
    if (top) await send({ type: 'page', page: meta(), frames: [...document.querySelectorAll('iframe[src^="http"]')]
      .filter(f => f.clientWidth > 300).map(f => new URL(f.src).hostname) });
    const v = videos(document).find(v => v.duration > 300 && v.readyState > 0);
    if (!v) return;
    if (done.get(v) !== v.currentSrc) {
      const r = await send({ type: 'resume' });
      done.set(v, v.currentSrc);
      if (r?.time) { v.currentTime = r.time; return; }
    }
    if (!v.paused) send({ type: 'progress', time: v.currentTime, duration: v.duration });
  }
  setInterval(tick, 5000); tick();
})();

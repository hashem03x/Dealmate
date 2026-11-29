// DealMate store badge: shown only when DealMate confirms the shop is active right now.
(() => {
  const TTL = 5 * 60 * 1000;
  const read = (key) => {
    try {
      const v = JSON.parse(sessionStorage.getItem(key) || 'null');
      return v && Date.now() - v.at < TTL ? v.data : null;
    } catch {
      return null;
    }
  };
  const write = (key, data) => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data }));
    } catch {
      /* storage unavailable */
    }
  };

  async function status(api, shop) {
    const key = `dealmate-badge:${shop}`;
    const cached = read(key);
    if (cached) return cached;
    const res = await fetch(`${api}/api/public/badge?shop=${encodeURIComponent(shop)}`, { credentials: 'omit' });
    const data = res.ok ? await res.json() : { active: false };
    write(key, data);
    return data;
  }

  async function show(badge) {
    try {
      const data = await status(badge.dataset.dealmateApi, badge.dataset.dealmateShop);
      // Only a positive answer with a DealMate https link reveals the badge.
      if (data && data.active === true && typeof data.url === 'string' && data.url.startsWith('https://')) {
        badge.querySelector('[data-dealmate-link]').href = data.url;
        badge.hidden = false;
        const note = badge.parentElement && badge.parentElement.querySelector('[data-dealmate-editor-note]');
        if (note) note.hidden = true;
      }
    } catch {
      /* network error: stay hidden */
    }
  }

  const run = () => document.querySelectorAll('[data-dealmate-badge]').forEach(show);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  // Theme editor: re-run when the block is added or its settings change.
  document.addEventListener('shopify:section:load', run);
  document.addEventListener('shopify:block:select', run);
})();

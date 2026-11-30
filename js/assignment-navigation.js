/* Existing bookmarks into a combined assignment article still open the right section. */
(() => {
  'use strict';
  const data = document.getElementById('assignment-anchors');
  if (!data) return;
  const anchors = JSON.parse(data.textContent);
  function followBookmark() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { return; }
    if (!Object.hasOwn(anchors, id)) return;
    const target = new URL(anchors[id], location.href);
    if (target.origin !== location.origin) return;
    target.search = location.search;
    location.replace(target.href);
  }
  followBookmark();
  window.addEventListener('hashchange', followBookmark);
})();

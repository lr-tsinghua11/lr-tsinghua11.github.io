/* global CONFIG */
(function() {
  'use strict';
  const modal = document.getElementById('modalSearch');
  const input = document.getElementById('local-search-input');
  const results = document.getElementById('local-search-result');
  if (!modal || !input || !results || modal.dataset.searchReady === 'true') return;
  const nativeModal = modal.tagName === 'DIALOG';
  const onModal = (name, callback, once = false) => {
    if (nativeModal) modal.addEventListener(name, callback, {once});
    else window.jQuery(modal)[once ? 'one' : 'on'](name, callback);
  };
  const hideModal = () => nativeModal ? window.LRSiteUI.closeSearch() : window.jQuery(modal).modal('hide');
  const showModal = () => nativeModal ? window.LRSiteUI.openSearch() : window.jQuery(modal).modal('show');
  const en = document.documentElement.lang === 'en';
  const words = en ? {
    title: 'Search', idle: 'Search papers and articles by keyword.', loading: 'Loading search…',
    error: 'Search could not load. Please try again.', retry: 'Try again',
    empty: 'No results. Try a different keyword.', paper: 'Paper', note: 'Article', page: 'Page',
    count: n => n + (n === 1 ? ' result' : ' results')
  } : {
    title: '搜索', idle: '输入关键词，搜索论文和文章。', loading: '正在加载搜索…',
    error: '搜索暂时无法加载，请重试。', retry: '重试',
    empty: '没有找到相关内容，换个关键词试试。', paper: '论文', note: '文章', page: '页面',
    count: n => '找到 ' + n + ' 条结果'
  };
  // Also support a cached page from before the status and retry controls were added.
  const status = document.getElementById('local-search-status') || document.createElement('p');
  if (!status.isConnected) {
    status.id = 'local-search-status';
    status.setAttribute('role', 'status');
    results.before(status);
  }
  const retry = document.getElementById('local-search-retry') || document.createElement('button');
  if (!retry.isConnected) {
    retry.id = 'local-search-retry';
    retry.type = 'button';
    results.before(retry);
  }
  retry.textContent = words.retry;
  retry.hidden = true;
  let records = null, pending = null, timer = null, composing = false, returnFocus = null;
  let opening = false, closeAfterOpen = false;

  function feedback(text, loading, failed) {
    status.textContent = text;
    status.classList.toggle('is-loading', !!loading);
    results.setAttribute('aria-busy', loading ? 'true' : 'false');
    retry.hidden = !failed;
  }
  function readRecords(xml) {
    return Array.from(xml.querySelectorAll('entry')).map(entry => {
      const get = name => entry.querySelector(name)?.textContent.trim() || '';
      const contentNode = entry.querySelector('content');
      let content = get('content');
      if (contentNode?.getAttribute('type') === 'html') {
        const doc = new DOMParser().parseFromString(content, 'text/html');
        doc.querySelectorAll('script, style, template').forEach(node => node.remove());
        content = doc.body.textContent.replace(/\s+/g, ' ').trim();
      }
      let url;
      try { url = new URL((en && get('url_en')) || get('url'), location.href); }
      catch (_) { return null; }
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return null;
      const title = get(en ? 'title_en' : 'title_zh') || get('title');
      if (!title) return null;
      const titles = [title, get('title'), get('title_zh'), get('title_en')].join(' ').toLowerCase();
      return {title, titles, content, url: url.href, type: get('type') || 'note',
        summary: get(en ? 'summary_en' : 'summary_zh') || content,
        searchable: (titles + ' ' + content).toLowerCase()};
    }).filter(Boolean);
  }
  function highlight(node, value, keywords) {
    const pattern = keywords.slice().sort((a, b) => b.length - a.length)
      .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const expression = new RegExp(pattern, 'gi');
    let offset = 0, match;
    while ((match = expression.exec(value))) {
      node.append(document.createTextNode(value.slice(offset, match.index)));
      const mark = document.createElement('mark');
      mark.textContent = match[0];
      node.append(mark);
      offset = match.index + match[0].length;
    }
    node.append(document.createTextNode(value.slice(offset)));
  }
  function excerpt(text, keywords) {
    const lower = text.toLowerCase();
    const positions = keywords.map(word => lower.indexOf(word)).filter(index => index >= 0);
    let start = Math.max(0, (positions.length ? Math.min(...positions) : 0) - 36);
    if (start > 0 && /[a-z]/i.test(text[start])) {
      const space = text.indexOf(' ', start);
      if (space > start && space - start < 24) start = space + 1;
    }
    let end = Math.min(text.length, start + 160);
    if (end < text.length && /[a-z]/i.test(text[end - 1] + text[end])) {
      const space = text.lastIndexOf(' ', end);
      if (space > end - 24) end = space;
    }
    return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }
  function search() {
    clearTimeout(timer);
    timer = null;
    if (records === null || composing) return;
    const query = input.value.trim().toLowerCase();
    results.replaceChildren();
    if (!query) {
      feedback(words.idle);
      return;
    }
    const keywords = [...new Set(query.split(/\s+/))];
    const matches = records.filter(record => keywords.every(word => record.searchable.includes(word)))
      .map(record => ({record, score: (record.title.toLowerCase() === query ? 100 : 0) +
        (record.titles.includes(query) ? 40 : 0) + keywords.reduce((score, word) => score + (record.titles.includes(word) ? 10 : 0), 0)}))
      .sort((a, b) => b.score - a.score);
    feedback(matches.length ? words.count(matches.length) : words.empty);
    const fragment = document.createDocumentFragment();
    matches.forEach(({record}) => {
      const link = document.createElement('a');
      link.href = record.url;
      link.className = 'list-group-item list-group-item-action site-search-result';
      const type = document.createElement('span');
      type.className = 'site-search-type';
      type.textContent = words[record.type] || words.page;
      const title = document.createElement('strong');
      title.className = 'site-search-title';
      highlight(title, record.title, keywords);
      link.append(type, title);
      if (record.summary) {
        const summary = document.createElement('span');
        summary.className = 'site-search-summary';
        highlight(summary, excerpt(record.summary, keywords), keywords);
        link.append(summary);
      }
      fragment.append(link);
    });
    results.append(fragment);
  }
  function loadIndex() {
    if (records !== null) { search(); return; }
    if (pending) return;
    results.replaceChildren();
    feedback(words.loading, true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    pending = fetch(CONFIG.search_path || '/local-search.xml', {signal:controller.signal, credentials:'same-origin'})
      .then(response => {
        if (!response.ok) throw new Error('Search index unavailable');
        return response.text();
      })
      .then(text => {
        const xml = new DOMParser().parseFromString(text, 'application/xml');
        if (xml.querySelector('parsererror')) throw new Error('Invalid search index');
        records = readRecords(xml);
        search();
      })
      .catch(() => { feedback(words.error, false, true); })
      .finally(() => { clearTimeout(timeout); pending = null; });
  }
  function schedule() {
    clearTimeout(timer);
    if (!composing) timer = setTimeout(search, 90);
  }
  input.addEventListener('input', schedule);
  input.addEventListener('compositionstart', () => { composing = true; clearTimeout(timer); });
  input.addEventListener('compositionend', () => { composing = false; schedule(); });
  retry.addEventListener('click', () => { input.focus(); loadIndex(); });
  input.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
    event.preventDefault();
    if (timer) search();
    const first = results.querySelector('a');
    if (first) event.key === 'Enter' ? first.click() : first.focus();
  });
  results.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = Array.from(results.querySelectorAll('a'));
    const index = links.indexOf(event.target.closest('a'));
    if (index < 0) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && index === 0) input.focus();
    else links[Math.max(0, Math.min(links.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
  });
  results.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(link.href);
    if (url.pathname !== location.pathname || url.search !== location.search || !url.hash) return;
    const destination = document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (!destination) return;
    event.preventDefault();
    returnFocus = destination.querySelector('h3 a') || destination;
    onModal('hidden.bs.modal', () => {
      if (location.hash !== url.hash) history.pushState(null, '', url.hash);
      destination.scrollIntoView({block: 'start'});
    }, true);
    hideModal();
  });
  onModal('show.bs.modal', event => {
    opening = true;
    closeAfterOpen = false;
    returnFocus = event.relatedTarget || event.detail?.relatedTarget || document.activeElement;
    if (nativeModal) window.LRSiteUI.closeMenu();
    else window.jQuery('#navbarSupportedContent').collapse('hide');
    loadIndex();
  });
  onModal('shown.bs.modal', () => {
    opening = false;
    if (closeAfterOpen) { hideModal(); return; }
    const alreadyFocused = document.activeElement === input;
    input.focus();
    if (!alreadyFocused && !composing) input.select();
  });
  modal.addEventListener('click', event => {
    if (opening && (event.target === modal || event.target.closest('[data-dismiss="modal"]'))) closeAfterOpen = true;
  });
  onModal('hidden.bs.modal', () => {
    opening = closeAfterOpen = composing = false;
    clearTimeout(timer);
    requestAnimationFrame(() => {
      if (modal.open || modal.classList.contains('show')) return;
      const visible = element => element?.isConnected && element.getClientRects().length;
      const target = visible(returnFocus) ? returnFocus : document.getElementById('navbar-toggler-btn');
      if (visible(target)) target.focus({preventScroll: true});
    });
  });
  const trigger = document.querySelector('#search-btn .nav-link');
  if (trigger) {
    trigger.title = words.title + ' (' + (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K') + ')';
    trigger.addEventListener('keydown', event => {
      if (event.key === ' ' && trigger.tagName !== 'BUTTON') { event.preventDefault(); trigger.click(); }
    });
  }
  if (!nativeModal) document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && opening && !event.isComposing) { closeAfterOpen = true; return; }
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || event.isComposing) return;
    const target = event.target;
    if (target.isContentEditable || target.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
    if (document.querySelector('.modal.show:not(#modalSearch)')) return;
    event.preventDefault();
    showModal();
  });
  // The shell may open while the small search module is still downloading.
  if (nativeModal && modal.open) {
    returnFocus = window.LRSiteUI.searchTrigger;
    loadIndex();
    input.focus({preventScroll:true});
  }
  modal.dataset.searchReady = 'true';
  modal.dispatchEvent(new CustomEvent('lr:search-ready'));
})();

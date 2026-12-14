/* Lightweight navigation and search for profile and article pages. */
(() => {
  'use strict';
  const navbar = document.getElementById('navbar');
  const menu = document.getElementById('navbarSupportedContent');
  const toggler = document.getElementById('navbar-toggler-btn');
  const topButton = document.getElementById('scroll-top-button');
  const search = document.getElementById('modalSearch');
  const desktop = matchMedia('(min-width:992px)');
  let searchTrigger = null, searchShown = false, backdropPressed = false;
  let oldBodyPadding = '';

  function setMenu(open) {
    if (!menu || !toggler) return;
    menu.classList.toggle('show', open);
    toggler.setAttribute('aria-expanded', String(open));
    navbar?.classList.toggle('navbar-col-show', open);
    toggler.querySelector('.animated-icon')?.classList.toggle('open', open);
  }
  const closeMenu = () => setMenu(false);
  toggler?.addEventListener('click', () => setMenu(!menu.classList.contains('show')));
  menu?.addEventListener('click', event => {
    if (event.target.closest('a:not(.dropdown-toggle)')) closeMenu();
  });
  document.addEventListener('pointerdown', event => {
    if (navbar && !navbar.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        document.querySelector('dialog[open], .modal.show') || !menu?.classList.contains('show')) return;
    event.preventDefault();
    closeMenu();
    toggler.focus({preventScroll:true});
  });
  desktop.addEventListener('change', event => { if (event.matches) closeMenu(); });

  // Scroll positions do not require measuring or laying out the document.
  let queued = false;
  const updateScroll = () => {
    queued = false;
    const y = window.scrollY;
    navbar?.classList.toggle('top-nav-collapse', y > 50);
    navbar?.classList.toggle('navbar-dark', y === 0);
    if (topButton) {
      const hidden = y < Math.min(480, innerHeight * .6);
      if (topButton.hidden !== hidden) topButton.hidden = hidden;
    }
  };
  const scheduleScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(updateScroll);
  };
  window.addEventListener('scroll', scheduleScroll, {passive:true});
  window.addEventListener('resize', scheduleScroll, {passive:true});
  window.addEventListener('pageshow', scheduleScroll);
  updateScroll();
  topButton?.addEventListener('click', () => {
    window.scrollTo({top:0, behavior:matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth'});
    document.getElementById('main-content')?.focus({preventScroll:true});
  });

  // The dialog remains usable if its search module fails or takes too long.
  const searchModule = document.querySelector('script[data-search-module], script[src*="/local-search.js"]');
  const searchStatus = search?.querySelector('#local-search-status');
  const searchResults = search?.querySelector('#local-search-result');
  const searchRetry = search?.querySelector('#local-search-retry');
  const searchEnglish = document.documentElement.lang === 'en';
  let moduleFailed = false, moduleTimer = null, retryScript = null;
  const searchReady = () => search?.dataset.searchReady === 'true';
  const stopModuleTimer = () => { clearTimeout(moduleTimer); moduleTimer = null; };
  const showModuleState = failed => {
    if (searchStatus) {
      searchStatus.textContent = failed
        ? (searchEnglish ? 'Search could not load. Please try again.' : '搜索暂时无法加载，请重试。')
        : (searchEnglish ? 'Loading search…' : '正在加载搜索…');
      searchStatus.classList.toggle('is-loading', !failed);
    }
    searchResults?.setAttribute('aria-busy', String(!failed));
    if (searchRetry) searchRetry.hidden = !failed;
  };
  const moduleUnavailable = () => {
    if (searchReady()) return;
    stopModuleTimer();
    moduleFailed = true;
    retryScript?.remove();
    retryScript = null;
    showModuleState(true);
  };
  const waitForModule = () => {
    showModuleState(moduleFailed);
    if (!moduleFailed && moduleTimer === null) moduleTimer = setTimeout(moduleUnavailable, 12000);
  };
  searchModule?.addEventListener('error', () => { if (!retryScript) moduleUnavailable(); }, {once:true});
  search?.addEventListener('lr:search-ready', () => {
    stopModuleTimer();
    moduleFailed = false;
    retryScript = null;
  });
  const checkInitialModule = () => { if (searchModule && !searchReady() && !retryScript) moduleUnavailable(); };
  if (document.readyState === 'complete') checkInitialModule();
  else document.addEventListener('DOMContentLoaded', checkInitialModule, {once:true});
  searchRetry?.addEventListener('click', () => {
    if (searchReady() || retryScript || !searchModule) return;
    search.querySelector('input')?.focus({preventScroll:true});
    moduleFailed = false;
    const script = document.createElement('script');
    const source = new URL(searchModule.src);
    // A fresh URL also permits retrying while the original request is stalled.
    source.searchParams.set('retry', Date.now().toString());
    script.src = source.href;
    script.async = true;
    retryScript = script;
    const finished = () => { if (retryScript === script && !searchReady()) moduleUnavailable(); };
    script.addEventListener('load', finished, {once:true});
    script.addEventListener('error', finished, {once:true});
    waitForModule();
    document.head.append(script);
  });

  // Native dialogs provide focus containment and Escape handling without a UI library.
  const emitSearch = name => search.dispatchEvent(new CustomEvent(name, {detail:{relatedTarget:searchTrigger}}));
  const finishSearch = () => {
    if (!searchShown || search.open) return;
    searchShown = false;
    search.classList.remove('show');
    search.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    document.body.style.paddingRight = oldBodyPadding;
    emitSearch('hidden.bs.modal');
    if (search.dataset.searchReady !== 'true' && searchTrigger?.isConnected) {
      (searchTrigger.getClientRects().length ? searchTrigger : toggler)?.focus({preventScroll:true});
    }
  };
  const closeSearch = () => {
    if (!search?.open) return;
    search.close();
    finishSearch();
  };
  const openSearch = (trigger = document.activeElement) => {
    if (!search || search.open) return;
    searchTrigger = trigger;
    closeMenu();
    const scrollbar = innerWidth - document.documentElement.clientWidth;
    oldBodyPadding = document.body.style.paddingRight;
    if (scrollbar > 0) document.body.style.paddingRight = scrollbar + 'px';
    document.body.classList.add('modal-open');
    searchShown = true;
    search.removeAttribute('aria-hidden');
    search.classList.add('show');
    if (!searchReady()) waitForModule();
    emitSearch('show.bs.modal');
    search.showModal();
    search.querySelector('input')?.focus({preventScroll:true});
    emitSearch('shown.bs.modal');
  };
  window.LRSiteUI = {openSearch, closeSearch, closeMenu, get searchTrigger() { return searchTrigger; }};
  document.querySelector('#search-btn .nav-link')?.addEventListener('click', event => {
    event.preventDefault();
    openSearch(event.currentTarget);
  });
  search?.addEventListener('close', finishSearch);
  search?.addEventListener('cancel', event => { event.preventDefault(); closeSearch(); });
  search?.addEventListener('keydown', event => {
    // A search input otherwise consumes Escape to clear its text first.
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!event.isComposing) closeSearch();
  });
  search?.addEventListener('pointerdown', event => { backdropPressed = event.target === search; });
  search?.addEventListener('click', event => {
    if (event.target.closest('[data-dismiss="modal"]') || (event.target === search && backdropPressed)) closeSearch();
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey ||
        event.key.toLowerCase() !== 'k' || event.isComposing) return;
    if (event.target.isContentEditable || event.target.closest('input, textarea, select') ||
        document.querySelector('dialog[open], .modal.show')) return;
    event.preventDefault();
    openSearch();
  });
})();

/* Keep the current section when switching between matching translated pages. */
(() => {
  const normalize = path => path.replace(/^\/en(?=\/)/, '').replace(/index\.html$/, '').replace(/\/$/, '') || '/';
  const switches = [...document.querySelectorAll('[data-language-switch]')].map(link => ({link, base: new URL(link.href)}));
  const update = () => {
    for (const {link, base} of switches) {
      const target = new URL(base.href);
      if (target.origin === location.origin && normalize(target.pathname) === normalize(location.pathname)) {
        let section;
        try { section = decodeURIComponent(location.hash.slice(1)); } catch (_) {}
        if (section && (document.getElementById(section) ||
            (section === 'all' && document.querySelector('[data-notes-filters]')))) target.hash = location.hash;
      }
      link.href = target.href;
    }
  };
  window.addEventListener('hashchange', update);
  window.addEventListener('pageshow', update);
  for (const {link} of switches) {
    // Also catch history.pushState() navigation and opening a link in a new tab.
    link.addEventListener('pointerdown', update);
    link.addEventListener('focus', update);
    link.addEventListener('click', update);
  }
  update();
})();

(() => {
  const filters=document.querySelector('[data-notes-filters]');
  if(filters) {
    const sections=Array.from(document.querySelectorAll('[data-notes-topic]'));
    const update=()=>{
      const raw=location.hash.slice(1);
      const key=sections.some(s=>s.dataset.notesTopic===raw) ? raw : 'all';
      sections.forEach(s=>s.hidden=key!=='all'&&key!==s.dataset.notesTopic);
      filters.querySelectorAll('[data-filter]').forEach(a=>a.setAttribute('aria-current',String(a.dataset.filter===key)));
    };
    window.addEventListener('hashchange',update);update();
  }
  const stats=document.querySelector('[data-site-statistics]');
  if(stats) {
    const preview=document.getElementById('review-bootstrap') || ['localhost','127.0.0.1','[::1]'].includes(location.hostname) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
    if(preview) {
      stats.querySelector('[data-preview-statistics]').hidden=false;
      const views=document.querySelector('.reading-views');
      if(views) views.title=document.documentElement.lang.startsWith('en') ? 'Local previews do not count toward article views.' : '本地预览不计入正式站阅读次数。';
    }
    else {
      const loadStatistics=()=>{
        if(document.querySelector('script[data-visit-counts]'))return;
        const values=[...stats.querySelectorAll('[data-statistic-value]')];
        const snapshot=stats.querySelector('[data-snapshot-statistics]');
        const seen=new Set();
        const showSnapshot=()=>{if(snapshot && seen.size<values.length)snapshot.hidden=false;};
        const timeout=setTimeout(showSnapshot,8000);
        const observer=new MutationObserver(()=>{
          values.forEach(value=>{
            const raw=value.textContent.trim();
            if(!/^\d+$/.test(raw))return;
            const count=Number(raw);
            if(!Number.isSafeInteger(count))return;
            seen.add(value);
            const formatted=count.toLocaleString('en-US');
            if(value.textContent!==formatted)value.textContent=formatted;
          });
          if(seen.size===values.length){
            clearTimeout(timeout);
            if(snapshot)snapshot.hidden=true;
            stats.removeAttribute('title');
            observer.disconnect();
          }
        });
        values.forEach(value=>observer.observe(value,{childList:true,characterData:true,subtree:true}));
        const script=document.createElement('script');
        script.src=stats.dataset.statisticsSrc.replace(/([^:])\/{2,}/g,'$1/');
        script.dataset.visitCounts='';script.async=true;
        script.addEventListener('error',()=>{clearTimeout(timeout);showSnapshot();observer.disconnect();},{once:true});
        document.body.append(script);
      };
      if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',loadStatistics,{once:true});
      else loadStatistics();
    }
  }
})();

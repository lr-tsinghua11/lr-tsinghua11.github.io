/* Close the compact outline before positioning the requested section. */
(() => {
  'use strict';
  const outline=document.querySelector('[data-reading-toc]');
  if (!outline) return;
  outline.addEventListener('click',event=>{
    const link=event.target.closest('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button>0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    let id;
    try { id=decodeURIComponent(link.hash.slice(1)); } catch (_) { return; }
    const target=document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    outline.open=false;
    if (location.hash!==link.hash) history.pushState(null,'',link.hash);
    requestAnimationFrame(()=>{
      if (!target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex','-1');
        target.addEventListener('blur',()=>target.removeAttribute('tabindex'),{once:true});
      }
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    });
  });
})();

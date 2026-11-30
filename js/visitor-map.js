/* One official image request records and displays recent IP geography. */
(() => {
  'use strict';
  const map=document.querySelector('[data-visitor-map]');
  if(!map)return;
  const caption=map.querySelector('[data-visitor-map-caption]');
  const image=map.querySelector('[data-visitor-map-image]');
  const en=document.documentElement.lang.startsWith('en');
  const domain=map.dataset.mapDomain;
  // The configured domain has its own counter. Previews must never write to it.
  const publicHost=location.hostname===domain || location.hostname==='www.'+domain;
  if(!publicHost || document.getElementById('review-bootstrap')){
    caption.textContent=en ? 'Visitor locations are shown on the live site.' : '访客分布在正式站点显示';
    map.dataset.state='preview';
    return;
  }
  const load=()=>{
    if(map.dataset.state)return;
    map.dataset.state='loading';
    const unavailable=()=>{
      caption.textContent=en ? 'Visitor locations are temporarily unavailable.' : '暂时无法加载访客分布';
      map.dataset.state='unavailable';
    };
    const timer=setTimeout(unavailable,12000);
    image.addEventListener('load',()=>{
      clearTimeout(timer);
      if(image.naturalWidth<160 || image.naturalHeight<80){unavailable();return;}
      image.hidden=false;
      map.querySelector('.visitor-map-base').hidden=true;
      map.dataset.state='ready';
      caption.textContent=en ? 'Recent homepage visitors' : '近期首页访客分布';
    },{once:true});
    image.addEventListener('error',()=>{clearTimeout(timer);unavailable();},{once:true});
    image.src=map.dataset.mapSrc;
  };
  // Load at low priority after the main page, with no polling or map library.
  // Record homepage visits even if the visitor does not scroll to the footer.
  const schedule=()=>{
    if(typeof requestIdleCallback==='function')requestIdleCallback(load,{timeout:2000});
    else setTimeout(load,500);
  };
  if(document.readyState==='complete')schedule();
  else window.addEventListener('load',schedule,{once:true});
})();

/* Read the provider's coordinate data as text and render our own SVG. */
(() => {
  'use strict';
  const MAX_POINTS=2000;
  const validSession=value=>typeof value==='string' && /^[a-zA-Z0-9,-]{16,128}$/.test(value);
  const project=(latitude,longitude)=>({x:(longitude+180)*3,y:(85-latitude)*3});

  // The widget endpoint wraps JSON in an assignment. Extract JSON without ever
  // evaluating the response or loading the provider's advertising/widget code.
  function readPacket(text,requestId){
    if(typeof text!=='string' || text.length>262144)throw new Error('Invalid map response');
    const input=text.trim();
    if(input.startsWith('{'))return JSON.parse(input);
    if(!/^[a-zA-Z0-9]{8,80}$/.test(requestId))throw new Error('Invalid map request');
    const prefix=new RegExp('^var\\s+LTF_PM_'+requestId+'\\s*=\\s*').exec(input);
    if(!prefix || input[prefix[0].length]!=='{')throw new Error('Unexpected map response');
    const start=prefix[0].length;
    let depth=0,quoted=false,escaped=false;
    for(let i=start;i<input.length;i++){
      const c=input[i];
      if(quoted){
        if(escaped)escaped=false;
        else if(c==='\\')escaped=true;
        else if(c==='"')quoted=false;
      }else if(c==='"')quoted=true;
      else if(c==='{')depth++;
      else if(c==='}' && --depth===0)return JSON.parse(input.slice(start,i+1));
    }
    throw new Error('Incomplete map response');
  }

  function parseWidgetPayload(text,requestId){
    const packet=readPacket(text,requestId);
    if(!packet || typeof packet!=='object' || Array.isArray(packet))throw new Error('Invalid map packet');
    const data=typeof packet.a==='string' ? JSON.parse(packet.a) : packet.a;
    if(!data || !Array.isArray(data.hot) || !Array.isArray(data.rec) || data.hot.length+data.rec.length>MAX_POINTS)throw new Error('Invalid map locations');
    const point=value=>{
      if(!value || !Number.isFinite(value.lat) || Math.abs(value.lat)>90 || !Number.isFinite(value.lon) || Math.abs(value.lon)>180)return null;
      return {...project(value.lat,value.lon),key:value.lat+','+value.lon,
        label:typeof value.n==='string' ? value.n.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,100) : ''};
    };
    const heat=new Map(),dots=new Map();
    data.hot.forEach(value=>{
      const p=point(value);
      if(!p || !Number.isFinite(value.w) || value.w<=0)return;
      if(!heat.has(p.key) || value.w>heat.get(p.key).weight)heat.set(p.key,{...p,weight:value.w});
      dots.set(p.key,p);
    });
    data.rec.forEach(value=>{const p=point(value);if(p)dots.set(p.key,p);});
    if(data.hot.length+data.rec.length && !dots.size)throw new Error('No valid map locations');
    return {heat:[...heat.values()],dots:[...dots.values()],session:validSession(packet.h) ? packet.h : ''};
  }

  // The parser is also exercised by the Node tests; it does not depend on the DOM.
  if(typeof module==='object' && module.exports)module.exports={parseWidgetPayload,project};
  if(typeof document==='undefined')return;
  const map=document.querySelector('[data-visitor-map]');
  if(!map || map.dataset.mapInitialized)return;
  map.dataset.mapInitialized='true';
  const caption=map.querySelector('[data-visitor-map-caption]');
  const description=map.querySelector('[data-visitor-map-description]');
  const en=document.documentElement.lang.startsWith('en');
  const domain=map.dataset.mapDomain;
  const svgNS='http://www.w3.org/2000/svg';

  // The detailed vector geometry is visual only; load it as the footer approaches.
  const showLand=()=>map.querySelectorAll('[data-visitor-land]').forEach(use=>use.setAttribute('href',map.dataset.mapLandSrc));
  if(typeof IntersectionObserver==='function'){
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();showLand();}
    },{rootMargin:'600px'});
    observer.observe(map);
  }else showLand();

  const publicHost=location.hostname===domain || location.hostname==='www.'+domain;
  if(!publicHost || document.getElementById('review-bootstrap')){
    caption.textContent=en ? 'Visitor locations are shown on the live site.' : '访客分布在正式站点显示';
    map.dataset.state='preview';
    return;
  }
  if(navigator.globalPrivacyControl===true || navigator.doNotTrack==='1' || window.doNotTrack==='1'){
    caption.textContent=en ? 'Visitor map disabled by your browser privacy preference.' : '已按浏览器隐私设置关闭访客地图';
    map.dataset.state='disabled';
    return;
  }

  function draw(data){
    const heat=document.createDocumentFragment(),dots=document.createDocumentFragment();
    const maximum=Math.max(1,...data.heat.map(point=>point.weight));
    data.heat.forEach(point=>{
      const relative=Math.log1p(point.weight)/Math.log1p(maximum);
      const circle=document.createElementNS(svgNS,'circle');
      circle.setAttribute('cx',point.x.toFixed(2));circle.setAttribute('cy',point.y.toFixed(2));
      circle.setAttribute('r',(28+20*relative).toFixed(2));
      circle.setAttribute('opacity',(.35+.55*relative).toFixed(2));
      circle.setAttribute('fill','url(#visitor-heat-color)');
      heat.append(circle);
    });
    data.dots.forEach(point=>{
      const circle=document.createElementNS(svgNS,'circle');
      circle.setAttribute('cx',point.x.toFixed(2));circle.setAttribute('cy',point.y.toFixed(2));circle.setAttribute('r','3.2');
      const title=document.createElementNS(svgNS,'title');title.textContent=point.label || (en ? 'Visitor location' : '访客地区');
      circle.append(title);dots.append(circle);
    });
    map.querySelector('[data-visitor-heat]').replaceChildren(heat);
    map.querySelector('[data-visitor-dots]').replaceChildren(dots);
    const names=[...new Set(data.dots.map(point=>point.label).filter(Boolean))].slice(0,12);
    if(names.length)description.textContent=en ? 'Recent visitor locations include '+names.join(', ')+'.' : '近期访客来自'+names.join('、')+'等地区。';
    caption.textContent=data.dots.length ? (en ? 'Recent homepage visitors' : '近期首页访客分布') : (en ? 'No recent visitor locations yet.' : '还没有近期访客地区记录');
    map.dataset.state=data.dots.length ? 'ready' : 'empty';
  }

  const load=async()=>{
    if(map.dataset.state)return;
    map.dataset.state='loading';
    caption.textContent=en ? 'Loading visitor locations' : '正在加载访客分布';
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);
      const requestId=[...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');
      const sessionKey='visitor-map-session:'+domain;
      let session='';try{session=sessionStorage.getItem(sessionKey) || '';}catch(_){}
      const url=new URL(map.dataset.mapEndpoint);
      url.search=new URLSearchParams({ranid:requestId,cookie_id:validSession(session) ? session : '',
        link:'https://'+domain+'/',title:document.title.slice(0,80),referrer:'',root:'1',ignore:'0',consent:'',
        clientwidth:String(innerWidth),clientheight:String(innerHeight),tp:String(navigator.maxTouchPoints || 0)});
      const response=await fetch(url,{mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'origin',signal:controller.signal});
      if(!response.ok)throw new Error('Map service unavailable');
      const data=parseWidgetPayload(await response.text(),requestId);
      if(data.session)try{sessionStorage.setItem(sessionKey,data.session);}catch(_){}
      draw(data);
    }catch(_){
      caption.textContent=en ? 'Visitor locations are temporarily unavailable.' : '暂时无法加载访客分布';
      map.dataset.state='unavailable';
    }finally{clearTimeout(timer);}
  };
  // One asynchronous geography request per homepage, independent of scrolling.
  const schedule=()=>{
    if(typeof requestIdleCallback==='function')requestIdleCallback(load,{timeout:2000});
    else setTimeout(load,500);
  };
  if(document.readyState==='complete')schedule();
  else window.addEventListener('load',schedule,{once:true});
})();

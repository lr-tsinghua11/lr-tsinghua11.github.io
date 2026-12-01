/* Validate the worker's coordinate data and render our own SVG. */
(() => {
  'use strict';
  const MAX_POINTS=2000;
  const REQUEST_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const validRequest=value=>typeof value==='string' && /^[a-zA-Z0-9]{50}$/.test(value);
  const validSession=value=>typeof value==='string' && /^[a-zA-Z0-9,-]{16,128}$/.test(value);
  const project=(latitude,longitude)=>({x:(longitude+180)*3,y:(85-latitude)*3});

  // PulseMaps silently returns an empty packet for request IDs of other lengths,
  // even with HTTP 200. Match the 50-character format used by its official widget.
  function createRequestId(random=globalThis.crypto){
    const bytes=new Uint8Array(50);random.getRandomValues(bytes);
    return [...bytes].map(byte=>REQUEST_ALPHABET[byte%REQUEST_ALPHABET.length]).join('');
  }

  // Accept JSON from the isolated loader, or a saved provider response. Never
  // evaluate provider code in the page's main JavaScript context.
  function readPacket(text,requestId){
    if(!validRequest(requestId))throw new Error('Invalid map request');
    if(typeof text!=='string' || text.length>262144)throw new Error('Invalid map response');
    const input=text.trim();
    if(input.startsWith('{'))return JSON.parse(input);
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
    // Rejected requests also return HTTP 200, with this sentinel and empty data.
    if(packet.c==='01' && !data.hot.length && !data.rec.length)throw new Error('Map request was not accepted');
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
  if(typeof module==='object' && module.exports)module.exports={parseWidgetPayload,project,createRequestId};
  if(typeof document==='undefined')return;
  const map=document.querySelector('[data-visitor-map]');
  if(!map || map.dataset.mapInitialized)return;
  map.dataset.mapInitialized='true';
  const caption=map.querySelector('[data-visitor-map-caption]');
  const description=map.querySelector('[data-visitor-map-description]');
  const en=document.documentElement.lang.startsWith('en');
  const domain=map.dataset.mapDomain;
  const svgNS='http://www.w3.org/2000/svg';
  const workerSource=new URL('visitor-map-worker.js?v=d54ca1d3fef2',document.currentScript.src);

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

  function loadPacket(url,requestId){
    return new Promise((resolve,reject)=>{
      // The provider rejects fetch/XHR (Sec-Fetch-Dest: empty). A classic worker
      // imports the data assignment as a script, retaining the site's referrer
      // without giving the response access to the page or its localStorage.
      const worker=new Worker(workerSource,{name:'visitor-map-data'});
      const finish=(error,payload)=>{
        clearTimeout(timer);worker.terminate();
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        if(error)reject(error);else resolve(payload);
      };
      const timer=setTimeout(()=>finish(new Error('Map service timed out')),10000);
      worker.onmessage=event=>{
        const reply=event.data;
        if(!reply || reply.requestId!==requestId || typeof reply.payload!=='string'){
          finish(new Error('Invalid map reply'));return;
        }
        finish(null,reply.payload);
      };
      worker.onerror=event=>{event.preventDefault();finish(new Error('Map service unavailable'));};
      worker.onmessageerror=()=>finish(new Error('Invalid map reply'));
      try{worker.postMessage({url:url.href,requestId});}
      catch(error){finish(error);}
    });
  }

  const load=async()=>{
    if(map.dataset.state)return;
    map.dataset.state='loading';
    caption.textContent=en ? 'Loading visitor locations' : '正在加载访客分布';
    try{
      const requestId=createRequestId();
      const sessionKey='visitor-map-session:'+domain;
      let session='';try{session=sessionStorage.getItem(sessionKey) || '';}catch(_){}
      const url=new URL(map.dataset.mapEndpoint);
      url.search=new URLSearchParams({ranid:requestId,cookie_id:validSession(session) ? session : '',
        link:'https://'+domain+'/',title:document.title.slice(0,80),referrer:'',root:'1',ignore:'0',consent:'',
        clientwidth:String(innerWidth),clientheight:String(innerHeight),tp:String(navigator.maxTouchPoints || 0)});
      const data=parseWidgetPayload(await loadPacket(url,requestId),requestId);
      if(data.session)try{sessionStorage.setItem(sessionKey,data.session);}catch(_){}
      draw(data);
    }catch(_){
      caption.textContent=en ? 'Visitor locations are temporarily unavailable.' : '暂时无法加载访客分布';
      map.dataset.state='unavailable';
    }
  };
  // One asynchronous geography request per homepage, independent of scrolling.
  const schedule=()=>{
    if(typeof requestIdleCallback==='function')requestIdleCallback(load,{timeout:2000});
    else setTimeout(load,500);
  };
  if(document.readyState==='complete')schedule();
  else window.addEventListener('load',schedule,{once:true});
})();

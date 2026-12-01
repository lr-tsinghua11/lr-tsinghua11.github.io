/* Load the provider's data assignment outside the page, then stop the worker. */
(() => {
  'use strict';
  self.onmessage=event=>{
    self.onmessage=null;
    try{
      const {url:input,requestId}=event.data || {};
      if(typeof input!=='string' || input.length>4096 || !/^[A-Za-z0-9]{50}$/.test(requestId))throw new Error('Invalid map request');
      const url=new URL(input);
      if(url.origin!=='https://livetrafficfeed.com' || url.pathname!=='/static/pulse-maps/jquery.js' ||
         url.username || url.password || url.hash || url.searchParams.get('ranid')!==requestId)throw new Error('Invalid map endpoint');
      // Only the small data response is loaded, never live.js or its ad widgets.
      // importScripts sends the script destination required by this endpoint.
      importScripts(url.href);
      const packet=self['LTF_PM_'+requestId];
      if(!packet || typeof packet!=='object' || Array.isArray(packet))throw new Error('Invalid map response');
      const payload=JSON.stringify({a:packet.a,h:packet.h,c:packet.c});
      if(payload.length>262144)throw new Error('Map response too large');
      self.postMessage({requestId,payload});
    }catch(_){
      self.postMessage({error:true});
    }finally{
      self.close();
    }
  };
})();

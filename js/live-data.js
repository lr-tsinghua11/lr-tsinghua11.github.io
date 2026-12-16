/* Public project metrics and dated Scholar snapshots, with daily browser caches. */
(() => {
  'use strict';
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const dayFormat = new Intl.DateTimeFormat('en',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  const calendarDay = (time=Date.now()) => {
    const parts=dayFormat.formatToParts(time);
    return ['year','month','day'].map(type => parts.find(part => part.type===type).value).join('-');
  };
  const today = () => calendarDay();
  const dateIsValid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const formatMetric = value => Intl.NumberFormat('en-US', value < 1_000_000 ? {} : {notation:'compact', maximumFractionDigits:1}).format(value);
  const snapshotsFrom = (rows, through=today()) => Array.isArray(rows) ? rows.filter(row =>
    row && dateIsValid(row.d) && row.d <= through && integer(row.total) && integer(row.h) &&
    (!row.observed_at || (Number.isFinite(Date.parse(row.observed_at)) && Date.parse(row.observed_at)<=Date.now()+5*60*1000 && calendarDay(Date.parse(row.observed_at))===row.d))
  ).map(row => ({d:row.d, total:row.total, h:row.h,...(row.observed_at ? {observed_at:row.observed_at} : {})}))
    .sort((a,b) => a.d.localeCompare(b.d)) : [];
  function recordedPoints(rows=[]) {
    const valid=Array.isArray(rows) ? rows.filter(row =>
      Array.isArray(row) && dateIsValid(row[0]) && row[0]<=today() && integer(row[1])
    ).map(([date,value])=>[date,value]) : [];
    return [...new Map(valid)].sort((a,b)=>a[0].localeCompare(b[0]))
      .map(([date,value])=>({date,value,kind:'snapshot'}));
  }
  function seriesWithHistory(history=[],snapshots=[],kind='history') {
    const recorded=recordedPoints(snapshots),first=recorded[0]?.date;
    const earlier=recordedPoints(history).filter(point=>!first || point.date<first)
      .map(point=>({...point,kind}));
    return [...earlier,...recorded];
  }
  function mergeScholar(points, baseline, snapshots=[], hindexPoints=[]) {
    const saved=rows=>recordedPoints(rows.filter(p=>p?.kind==='snapshot').map(p=>[p.date,p.value]));
    const recorded = new Map(saved(points).map(p => [p.date, p.value]));
    const hRecorded = new Map(saved(hindexPoints).map(p => [p.date,p.value]));
    let latest = {...baseline};
    for (const row of snapshotsFrom(snapshots)) {
      recorded.set(row.d, row.total);
      hRecorded.set(row.d, row.h);
      // An older upstream feed must never replace a newer, verified local snapshot.
      if (row.d > latest.date) latest = {date:row.d, total:row.total, h:row.h};
    }
    recorded.set(baseline.date, baseline.total);
    hRecorded.set(baseline.date, baseline.h);
    const data=seriesWithHistory(points.filter(p=>p.kind==='history').map(p=>[p.date,p.value]),[...recorded]);
    const hindex=seriesWithHistory(hindexPoints.filter(p=>p.kind==='partial').map(p=>[p.date,p.value]),[...hRecorded],'partial');
    return {data, latest, hindex};
  }
  function mergeDailyScholar(points, baseline, snapshots=[], hindexPoints=[], cutoff) {
    if (!dateIsValid(cutoff)) throw new TypeError('Missing citation history cutoff');
    const hByDay=new Map(hindexPoints.filter(p=>p.kind==='snapshot').map(p=>[p.date,p.value]));
    const saved=points.filter(p=>p.kind==='snapshot' && hByDay.has(p.date))
      .map(p=>({d:p.date,total:p.value,h:hByDay.get(p.date)}));
    const byDay=new Map(snapshotsFrom(saved).filter(row=>row.d>=cutoff).map(row=>[row.d,row]));
    const base={d:baseline.date,total:baseline.total,h:baseline.h,...(baseline.observed_at ? {observed_at:baseline.observed_at} : {})};
    if (snapshotsFrom([base]).length && base.d>=cutoff) byDay.set(base.d,base);
    for (const row of snapshotsFrom(snapshots)) {
      if (row.d<cutoff) continue;
      const prior=byDay.get(row.d);
      // A newer timestamp can replace a same-day value, including a downward correction.
      if (prior && (!row.observed_at || (prior.observed_at && Date.parse(row.observed_at)<=Date.parse(prior.observed_at)))) continue;
      byDay.set(row.d,row);
    }
    const observations=[...byDay.values()].sort((a,b)=>a.d.localeCompare(b.d));
    const early=rows=>rows.filter(p=>p.kind==='publication' && p.date<cutoff);
    const last=observations.at(-1);
    return {
      data:[...early(points),...observations.map(row=>({date:row.d,value:row.total,kind:'snapshot'}))],
      hindex:[...early(hindexPoints),...observations.map(row=>({date:row.d,value:row.h,kind:'snapshot'}))],
      latest:last ? {date:last.d,total:last.total,h:last.h,...(last.observed_at ? {observed_at:last.observed_at} : {})} : {...baseline}
    };
  }
  function scholarPayload(payload) {
    if (Array.isArray(payload)) {
      const snapshots=snapshotsFrom(payload);
      return snapshots.length ? {snapshots} : null;
    }
    if (payload?.schema_version!==1 || payload.user!=='-MGuqDcAAAAJ' || !payload.latest) return null;
    const snapshots=snapshotsFrom(payload.snapshots),last=snapshots.at(-1);
    if (!last || ['d','total','h','observed_at'].some(key=>last[key]!==payload.latest[key])) return null;
    if (!/^profiles\/\d{4}-\d{2}-\d{2}\/\d{8}T\d{12}Z\.json$/.test(payload.profile_path || '')) return null;
    return {snapshots,latest:payload.latest,profile_path:payload.profile_path};
  }
  function scholarCacheFresh(cache, now=Date.now()) {
    if (!cache || !Number.isFinite(cache.checkedAt) || cache.checkedAt<=0 || cache.checkedAt>now ||
        calendarDay(cache.checkedAt)!==calendarDay(now)) return false;
    const latest=snapshotsFrom(cache.payload?.snapshots,calendarDay(now)).at(-1);
    const interval=latest?.d===calendarDay(now) ? 60*60*1000 : 15*60*1000;
    return now-cache.checkedAt<interval;
  }
  function validScholarProfile(profile, latest) {
    if (profile?.schema_version!==2 || profile.user!=='-MGuqDcAAAAJ' || !Array.isArray(profile.publications) ||
        !latest || !snapshotsFrom([profile]).length || ['d','observed_at','total','h','i10','paper_count'].some(key=>profile[key]!==latest[key])) return false;
    const papers=profile.publications;
    if (papers.length!==profile.paper_count || new Set(papers.map(p=>p.id)).size!==papers.length ||
        papers.some(p=>!p.id || typeof p.title!=='string' || !integer(p.citations))) return false;
    try {
      if (papers.some(p=>[p.detail_url,...(p.cited_by_url ? [p.cited_by_url] : [])].some(url=>
        new URL(url).origin!=='https://scholar.google.com'))) return false;
    } catch (_) {return false;}
    const counts=papers.map(p=>p.citations).sort((a,b)=>b-a);
    return counts.reduce((a,b)=>a+b,0)===profile.total && counts.filter((n,i)=>n>=i+1).length===profile.h &&
      counts.filter(n=>n>=10).length===profile.i10;
  }
  function metricFrom(provider, payload, date=today()) {
    if (!payload || !dateIsValid(date)) return null;
    if (provider === 'github' && integer(payload.stargazers_count)) return {stars:payload.stargazers_count,date};
    // downloads is a recent window; only downloadsAllTime matches the site's total label.
    if (provider === 'huggingface' && integer(payload.downloadsAllTime)) {
      return {downloads:payload.downloadsAllTime,date};
    }
    return null;
  }
  const modelId = value => typeof value==='string' && /^[\w.-]+\/[\w.-]+$/.test(value);
  const modelVariants = base => [base,base+'-FP8',base+'-BF16'];
  function modelSeriesFrom(payload,bases,date=today(),requiredMembers=[]) {
    if (!Array.isArray(payload) || !dateIsValid(date) || !Array.isArray(bases) || !bases.length ||
      !bases.every(modelId) || new Set(bases).size!==bases.length || !Array.isArray(requiredMembers)) return null;
    const allowed=new Set(bases.flatMap(modelVariants)),members={};
    for (const row of payload) {
      if (!row || !allowed.has(row.id)) continue;
      // Never substitute recent downloads, or count a repository twice across API pages.
      if (!integer(row.downloadsAllTime)) return null;
      if (Object.hasOwn(members,row.id) && members[row.id]!==row.downloadsAllTime) return null;
      members[row.id]=row.downloadsAllTime;
    }
    if (![...bases,...requiredMembers].every(id => allowed.has(id) && Object.hasOwn(members,id))) return null;
    const downloads=Object.values(members).reduce((total,value) => total+value,0);
    return integer(downloads) ? {scope:'series',downloads,date,bases:[...bases],members} : null;
  }
  function huggingFacePayload(payload,now=Date.now()) {
    if (payload?.schema_version!==1 || payload.source!=='Hugging Face' || payload.timezone!=='Asia/Shanghai' ||
      !dateIsValid(payload.date) || payload.date>calendarDay(now) ||
      typeof payload.observed_at!=='string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(payload.observed_at) || !Number.isFinite(Date.parse(payload.observed_at)) ||
      Date.parse(payload.observed_at)>now+5*60*1000 || calendarDay(Date.parse(payload.observed_at))!==payload.date ||
      !/^[a-f0-9]{64}$/.test(payload.config_sha256 || '') ||
      !payload.metrics || typeof payload.metrics!=='object' || Array.isArray(payload.metrics) || !Object.keys(payload.metrics).length) return null;
    if (Object.keys(payload).some(key=>!['schema_version','source','timezone','date','observed_at','config_sha256','metrics'].includes(key))) return null;
    for (const [project,metric] of Object.entries(payload.metrics)) {
      if (!/^(models|datasets|series)\/[\w.-]+\/[\w.-]+$/.test(project) || !metric || typeof metric!=='object' ||
        metric.date!==payload.date || !integer(metric.downloads)) return null;
      if (project.startsWith('series/')) {
        if (metric.scope!=='series' || !Array.isArray(metric.bases) || !metric.bases.every(base=>modelId(base) && base.startsWith(project.split('/')[1]+'/')) ||
          !metric.members || typeof metric.members!=='object' || Array.isArray(metric.members) ||
          Object.keys(metric).some(key=>!['scope','downloads','date','bases','members'].includes(key))) return null;
        const rows=Object.entries(metric.members).map(([id,downloadsAllTime])=>({id,downloadsAllTime}));
        const verified=modelSeriesFrom(rows,metric.bases,metric.date);
        if (!verified || verified.downloads!==metric.downloads || Object.keys(verified.members).length!==rows.length) return null;
      } else if (Object.keys(metric).some(key=>!['downloads','date','likes','monthly_downloads'].includes(key)) ||
        ['likes','monthly_downloads'].some(key=>Object.hasOwn(metric,key) && !integer(metric[key]))) return null;
    }
    return payload;
  }
  function huggingFaceCacheFresh(cache,now=Date.now()) {
    if (!cache || !Number.isFinite(cache.checkedAt) || cache.checkedAt<=0 || cache.checkedAt>now ||
      calendarDay(cache.checkedAt)!==calendarDay(now)) return false;
    const payload=huggingFacePayload(cache.payload,now);
    if (!payload) return false;
    const interval=payload.date===calendarDay(now) ? 15*60*1000 : 5*60*1000;
    return now-cache.checkedAt<interval;
  }
  function metricDescription(provider, metric, en=false) {
    const exact=value => value.toLocaleString('en-US');
    if (provider==='huggingface' && metric.scope==='series') {
      const label=metric.bases[0].split('/')[1];
      const scope=en ? `${label} series · ${exact(metric.downloads)} all-time downloads` : `${label} 系列 · ${exact(metric.downloads)} 历史累计下载`;
      const breakdown=metric.bases.map(base => `${base.split('/')[1]}: ${exact(modelVariants(base).reduce((total,id) => total+(metric.members[id] || 0),0))}`);
      return [`Hugging Face · ${scope} · ${en ? 'as of' : '截至'} ${metric.date}`,
        en ? 'Official model repositories, including FP8 / BF16 variants.' : '统计官方模型仓库，包含 FP8 / BF16 版本。',...breakdown].join('\n');
    }
    return provider === 'github'
      ? `GitHub · ${exact(metric.stars)} stars · ${en ? 'as of' : '截至'} ${metric.date}`
      : `Hugging Face · ${exact(metric.downloads)} ${en ? 'total downloads' : '累计下载'} · ${en ? 'as of' : '截至'} ${metric.date}`;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {snapshotsFrom,recordedPoints,seriesWithHistory,mergeScholar,mergeDailyScholar,scholarPayload,scholarCacheFresh,validScholarProfile,metricFrom,modelSeriesFrom,huggingFacePayload,huggingFaceCacheFresh,metricDescription,formatMetric,calendarDay};
  if (typeof document === 'undefined') return;

  const en=document.documentElement.lang.startsWith('en');
  const readCache = key => {try {return JSON.parse(localStorage.getItem(key));} catch (_) {return null;}};
  const writeCache = (key,value) => {try {localStorage.setItem(key,JSON.stringify(value));} catch (_) {}};
  const fresh = cached => cached && Number.isFinite(cached.checkedAt) && cached.checkedAt > 0 && cached.checkedAt <= Date.now() &&
    calendarDay(cached.checkedAt) === today();
  const editing = () => document.body.classList.contains('is-reviewing') || new URLSearchParams(location.search).get('edit') === '1';
  const fetchJSON = async url => {
    const controller=new AbortController(), timer=setTimeout(() => controller.abort(),5500);
    try {
      const response=await fetch(url,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-cache'});
      if (!response.ok) throw Error('Public data unavailable');
      return await response.json();
    } finally {clearTimeout(timer);}
  };
  const getFeed = async (url, parse) => {
    const fallback=url.replace(/^https:\/\/raw\.githubusercontent\.com\/lr-tsinghua11\/lr-tsinghua11\.github\.io\/(scholar-data|huggingface-data)\//,
      'https://cdn.jsdelivr.net/gh/lr-tsinghua11/lr-tsinghua11.github.io@$1/');
    for (const source of new Set([url,fallback])) {
      try {const data=parse(await fetchJSON(source)); if (data && (!Array.isArray(data) || data.length)) return data;} catch (_) {}
    }
    throw Error('No valid public records');
  };

  const huggingFaceKey='rui-profile:huggingface:v1';
  let huggingFaceCached=readCache(huggingFaceKey),huggingFaceRequest=null,huggingFaceRetryAfter=0;
  if (!huggingFacePayload(huggingFaceCached?.payload)) huggingFaceCached=null;
  const getHuggingFace = async () => {
    if (huggingFaceCacheFresh(huggingFaceCached)) return huggingFaceCached.payload;
    if (huggingFaceRequest) return huggingFaceRequest;
    if (Date.now()<huggingFaceRetryAfter) throw Error('Public download feed is temporarily unavailable');
    huggingFaceRequest=(async()=>{
      try {
        const version=Math.floor(Date.now()/(15*60*1000));
        let payload=await getFeed('https://raw.githubusercontent.com/lr-tsinghua11/lr-tsinghua11.github.io/huggingface-data/latest.json?v='+version,huggingFacePayload);
        if (huggingFaceCached && Date.parse(huggingFaceCached.payload.observed_at)>Date.parse(payload.observed_at)) payload=huggingFaceCached.payload;
        huggingFaceCached={checkedAt:Date.now(),payload};
        writeCache(huggingFaceKey,huggingFaceCached);
        return payload;
      } catch (error) {
        huggingFaceRetryAfter=Date.now()+15*60*1000;
        throw error;
      } finally {huggingFaceRequest=null;}
    })();
    return huggingFaceRequest;
  };

  const profileRequests=new Map();
  const refreshRecordDetails = async (payload,config) => {
    const records=document.querySelector('[data-scholar-records]');
    if (!records || !payload.profile_path || !payload.latest) return;
    const cacheKey='rui-profile:scholar-profile:v1';
    let profile=readCache(cacheKey);
    if (!validScholarProfile(profile,payload.latest)) {
      const url=config.sources.snapshots.replace(/[^/]+$/,payload.profile_path);
      if (!profileRequests.has(url)) profileRequests.set(url,getFeed(url,value=>validScholarProfile(value,payload.latest) ? value : null));
      try {profile=await profileRequests.get(url);writeCache(cacheKey,profile);}
      catch (_) {return;}
      finally {profileRequests.delete(url);}
    }
    if (editing() || Date.parse(profile.observed_at)<Date.parse(records.dataset.scholarObserved)) return;
    records.dataset.scholarObserved=profile.observed_at;
    records.querySelectorAll('[data-scholar-record-value]').forEach(node=>{
      node.textContent=profile[node.dataset.scholarRecordValue].toLocaleString('en-US');
    });
    const time=records.querySelector('[data-scholar-observed]');
    time.dateTime=profile.observed_at;
    time.textContent=new Intl.DateTimeFormat(en ? 'en-GB' : 'zh-CN',{
      timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(profile.observed_at));
    const rows=profile.publications.map(paper=>{
      const row=document.createElement('tr'),title=document.createElement('td'),count=document.createElement('td');
      const link=document.createElement('a');
      link.href=paper.detail_url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=paper.title;
      title.append(link);
      if (paper.cited_by_url) {
        const cited=document.createElement('a');
        cited.href=paper.cited_by_url;cited.target='_blank';cited.rel='noopener noreferrer';
        cited.setAttribute('aria-label',(en ? 'Papers citing: ' : '查看引用论文：')+paper.title);
        cited.textContent=paper.citations.toLocaleString('en-US');count.append(cited);
      } else count.textContent=paper.citations.toLocaleString('en-US');
      row.append(title,count);return row;
    });
    records.querySelector('[data-scholar-papers]').replaceChildren(...rows);
  };

  const refreshers=[];
  document.querySelectorAll('[data-scholar-feed]').forEach(node => {
    const config=JSON.parse(node.textContent), section=node.closest('.citations-section');
    const figure=section.querySelector('[data-citation-metric="citations"]');
    const hFigure=section.querySelector('[data-citation-metric="hindex"]');
    const original=window.LRCitationCurve.expandDaily(JSON.parse(figure.querySelector('[data-citation-data]').textContent));
    const originalH=hFigure ? window.LRCitationCurve.expandDaily(JSON.parse(hFigure.querySelector('[data-citation-data]').textContent)) : [];
    const key='rui-profile:scholar:v2', status=section.querySelector('[data-scholar-status]');
    let cached=readCache(key), busy=false, pending=null;
    const apply = () => {
      if (!pending || editing()) return;
      const {data,latest,hindex}=pending;
      section.querySelector('[data-scholar-total]').textContent=latest.total.toLocaleString('en-US');
      section.querySelector('[data-scholar-hindex]').textContent=latest.h;
      const date=section.querySelector('[data-scholar-date]');
      date.textContent=latest.date;date.dateTime=latest.date;
      const dates=[...data,...hindex].map(point=>point.date).sort();
      section.dataset.citationStart=dates[0];
      section.dataset.citationEnd=dates.at(-1);
      for (const [chart,values,metric] of [[figure,data,'citations'],[hFigure,hindex,'hindex']]) {
        if (!chart) continue;
        // Charts initialize on scroll. Persist the payload before dispatching the update.
        chart.querySelector('[data-citation-data]').textContent=JSON.stringify(window.LRCitationCurve.compactDaily(values));
        chart.querySelector('desc').textContent=window.LRCitationCurve.description(values.at(-1),metric,en,section.dataset.citationBasis);
        chart.dispatchEvent(new CustomEvent('lr:citations-updated',{detail:values}));
      }
      void refreshRecordDetails(cached?.payload || {},config);
    };
    const accept = payload => {
      if (!payload || !Array.isArray(payload.snapshots)) return;
      // The retrospective prefix stays unchanged; only real later observations extend it.
      pending=config.cutoff ? mergeDailyScholar(original,config.snapshot,payload.snapshots,originalH,config.cutoff)
        : mergeScholar(original,config.snapshot,payload.snapshots,originalH);
      apply();
    };
    const checked = (date, latest) => {
      status.dataset.checkedDate=date;
      const current=latest===today();
      status.dataset.refreshState=current ? 'checked' : 'stale';
      status.textContent=current ? (en ? 'Updated today' : '今日已更新') : (en ? 'Awaiting update' : '等待更新');
      status.title=en ? `Last checked ${date}; latest record: ${latest}.` : `上次检查：${date}；最新记录：${latest}。`;
    };
    accept(cached?.payload);
    if (Number.isFinite(cached?.checkedAt) && cached.checkedAt > 0 && cached.checkedAt <= Date.now()) checked(calendarDay(cached.checkedAt),pending?.latest.date || config.snapshot.date);
    const refresh = async () => {
      if (busy || scholarCacheFresh(cached)) return;
      busy=true;
      try {
        const payload=await getFeed(config.sources.snapshots,scholarPayload);
        if (!payload.snapshots.length) throw Error('No Scholar observations');
        cached={checkedAt:Date.now(),payload};writeCache(key,cached);accept(payload);
        checked(today(),pending.latest.date);
      } catch (_) {
        status.dataset.refreshState='offline';
        status.textContent=en ? 'Update unavailable' : '暂时无法更新';
        status.title=en ? 'Citations could not be updated. Showing the latest saved record.' : '引用数据暂时无法更新，当前显示最近保存的记录。';
      }
      busy=false;
    };
    document.addEventListener('lr:review-mode',apply);
    refreshers.push(refresh);
  });

  const projects=new Map();
  document.querySelectorAll('[data-project-metric]').forEach(node => {
    const {provider,project}=node.dataset;
    let series=null;
    if (provider==='huggingface' && /^series\/[\w.-]+\/[\w.-]+$/.test(project)) {
      try {
        const bases=JSON.parse(node.dataset.seriesBases),requiredMembers=JSON.parse(node.dataset.seriesMembers);
        if (!Array.isArray(bases) || !bases.length || !bases.every(modelId) || !Array.isArray(requiredMembers) || !requiredMembers.every(modelId)) return;
        series={bases,requiredMembers};
      } catch (_) { return; }
    }
    const valid=provider === 'github' ? /^[\w.-]+\/[\w.-]+$/.test(project) : provider==='huggingface' && (series || /^(models|datasets)\/[\w.-]+\/[\w.-]+$/.test(project));
    if (!valid) return;
    const id=provider+':'+project;
    if (!projects.has(id)) projects.set(id,{provider,project,series,nodes:[]});
    projects.get(id).nodes.push(node);
  });
  const projectJobs=[];
  for (const [id,{provider,project,series,nodes}] of projects) {
    const key='rui-profile:metric:v1:'+id;
    let cached=provider==='github' ? readCache(key) : null,busy=false,pending=null;
    const validMetric = metric => {
      if (!metric || !dateIsValid(metric.date) || metric.date>today()) return false;
      if (!series) return provider === 'github' ? integer(metric.stars) : integer(metric.downloads);
      if (metric.scope!=='series' || !Array.isArray(metric.bases) || metric.bases.join('|')!==series.bases.join('|') ||
        !metric.members || typeof metric.members!=='object' || Array.isArray(metric.members)) return false;
      const rows=Object.entries(metric.members).map(([id,downloadsAllTime]) => ({id,downloadsAllTime}));
      const verified=modelSeriesFrom(rows,series.bases,metric.date,series.requiredMembers);
      return verified && verified.downloads===metric.downloads && Object.keys(verified.members).length===rows.length;
    };
    const apply = metric => {
      if (!validMetric(metric)) return;
      pending=metric;
      if (editing()) return;
      for (const node of nodes) {
        if (metric.date < node.dataset.metricDate) continue;
        if (metric.date===node.dataset.metricDate && node.dataset.metricObserved &&
          (!metric.observed_at || Date.parse(metric.observed_at)<Date.parse(node.dataset.metricObserved))) continue;
        node.querySelectorAll('[data-metric-value]').forEach(value => {value.textContent=formatMetric(metric[value.dataset.metricValue]);});
        node.dataset.metricDate=metric.date;
        if (metric.observed_at) node.dataset.metricObserved=metric.observed_at;
        node.title=metricDescription(provider,metric,en);
        node.setAttribute('aria-label',node.title);
      }
    };
    apply(cached?.metric);
    const saved=huggingFaceCached?.payload;
    if (provider==='huggingface' && saved?.metrics[project]) apply({...saved.metrics[project],observed_at:saved.observed_at});
    const refresh = async () => {
      if (busy || (fresh(cached) && validMetric(cached.metric))) return;
      busy=true;
      try {
        if (provider==='huggingface') {
          const payload=await getHuggingFace();
          if (payload.metrics[project]) apply({...payload.metrics[project],observed_at:payload.observed_at});
        } else {
          const metric=metricFrom(provider,await fetchJSON('https://api.github.com/repos/'+project));
          if (metric) {cached={checkedAt:Date.now(),metric};writeCache(key,cached);apply(metric);}
        }
      } catch (_) { /* The verified static snapshot stays visible when a service is unavailable. */ }
      finally {busy=false;}
    };
    document.addEventListener('lr:review-mode',() => apply(pending));
    projectJobs.push({nodes,refresh});
  }
  const visibleProjects=new Set();
  let projectsRunning=false,projectsPending=false;
  const refreshProjects = async () => {
    projectsPending=true;
    if (projectsRunning) return;
    projectsRunning=true;
    try {
      while (projectsPending) {
        projectsPending=false;
        const queue=[...visibleProjects];
        await Promise.all(Array.from({length:Math.min(3,queue.length)},async () => {
          while (queue.length) await queue.shift().refresh();
        }));
      }
    } finally { projectsRunning=false; }
  };
  const scheduleProjects=()=>{
    if ('requestIdleCallback' in window) requestIdleCallback(refreshProjects,{timeout:1500});
    else setTimeout(refreshProjects,100);
  };
  if ('IntersectionObserver' in window) {
    const jobsByNode=new Map();
    const observer=new IntersectionObserver(entries=>{
      let added=false;
      entries.forEach(entry=>{
        if (!entry.isIntersecting) return;
        const job=jobsByNode.get(entry.target);
        if (visibleProjects.has(job)) return;
        visibleProjects.add(job);added=true;
        job.nodes.forEach(node=>observer.unobserve(node));
      });
      if (added) scheduleProjects();
    },{rootMargin:'250px 0px'});
    projectJobs.forEach(job=>job.nodes.forEach(node=>{jobsByNode.set(node,job);observer.observe(node);}));
  } else {
    projectJobs.forEach(job=>visibleProjects.add(job));
  }
  refreshers.push(refreshProjects);
  const refreshAll = () => refreshers.forEach(refresh => {void refresh();});
  refreshAll();
  document.addEventListener('visibilitychange',() => {if (!document.hidden) refreshAll();});
  setInterval(() => {if (!document.hidden) refreshAll();},15*60*1000);
})();

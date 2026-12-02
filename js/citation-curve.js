/* Shared citation data and chart geometry for static and responsive plots. */
(function(root, factory) {
  const api=factory();
  if (typeof module === 'object' && module.exports) module.exports=api;
  else root.LRCitationCurve=api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  const round=value => +value.toFixed(3);
  const position=p => round(p.x)+','+round(p.y);
  function endpoint(h0,h1,d0,d1) {
    let slope=((2*h0+h1)*d0-h0*d1)/(h0+h1);
    if (Math.sign(slope)!==Math.sign(d0)) slope=0;
    else if (Math.sign(d0)!==Math.sign(d1) && Math.abs(slope)>3*Math.abs(d0)) slope=3*d0;
    return slope;
  }
  function segments(points) {
    if (points.length<2) return [];
    const h=[], delta=[], tangent=[];
    for (let i=0;i<points.length-1;i++) {
      const distance=points[i+1].x-points[i].x;
      if (!(distance>0)) throw new RangeError('Citation dates must increase');
      h.push(distance);delta.push((points[i+1].y-points[i].y)/distance);
    }
    const n=points.length;
    if (n===2) tangent.push(delta[0],delta[0]);
    else {
      tangent[0]=endpoint(h[0],h[1],delta[0],delta[1]);
      for (let i=1;i<n-1;i++) {
        if (delta[i-1]===0 || delta[i]===0 || Math.sign(delta[i-1])!==Math.sign(delta[i])) tangent[i]=0;
        else {
          const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];
          tangent[i]=(w1+w2)/(w1/delta[i-1]+w2/delta[i]);
        }
      }
      tangent[n-1]=endpoint(h[n-2],h[n-3],delta[n-2],delta[n-3]);
    }
    return h.map((distance,i) => ({
      from:points[i],to:points[i+1],
      c1:{x:points[i].x+distance/3,y:points[i].y+tangent[i]*distance/3},
      c2:{x:points[i+1].x-distance/3,y:points[i+1].y-tangent[i+1]*distance/3}
    }));
  }
  function paths(points,firstRecorded=0) {
    if (!points.length) return {line:'',history:'',recorded:''};
    const curves=segments(points);
    const path=(start,end) => 'M'+position(points[start])+curves.slice(start,end).map(s =>
      ' C'+position(s.c1)+' '+position(s.c2)+' '+position(s.to)).join('');
    const split=Math.max(0,Math.min(points.length-1,firstRecorded));
    // Split one interpolated path so the slope stays continuous at the source boundary.
    return {line:path(0,points.length-1),history:split ? path(0,split) : '',recorded:path(split,points.length-1)};
  }
  function steps(points) {
    if (!points.length) return '';
    return 'M'+position(points[0])+points.slice(1).map((point,i) => {
      if (!(point.x>points[i].x)) throw new RangeError('Citation dates must increase');
      if (point.y!==points[i].y) return ' H'+round(point.x)+' V'+round(point.y);
      return i===points.length-2 ? ' H'+round(point.x) : '';
    }).join('');
  }
  function timeTicks(start,end,width) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end<start) return [];
    const yearly=end-start>730*86400000,span=Math.max(1,end-start);
    const cursor=new Date(start),ticks=[];
    cursor.setUTCHours(0,0,0,0);
    cursor.setUTCDate(1);
    if (yearly) cursor.setUTCMonth(0);
    const advance=()=>yearly ? cursor.setUTCFullYear(cursor.getUTCFullYear()+1) : cursor.setUTCMonth(cursor.getUTCMonth()+1);
    if (+cursor<start) advance();
    let previous=-Infinity;
    for (;+cursor<=end;advance()) {
      const position=(+cursor-start)/span*width;
      if (position-previous<64) continue;
      ticks.push({time:+cursor,label:cursor.toISOString().slice(0,yearly ? 4 : 7)});
      previous=position;
    }
    return ticks.length ? ticks : [{time:start,label:new Date(start).toISOString().slice(0,10)}];
  }
  function readout(point,metric,en=false) {
    const value=metric==='hindex' ? 'h-index '+point.value
      : point.value.toLocaleString('en-US')+(en ? ' citations' : ' 次引用');
    return point.date+' · '+value;
  }
  const publicationText={
    zh:{
      modeLabel:'含估算',
      axis:'日期（UTC）',
      sourceName:'出版信息提交时间（Crossref，估算）',
      note:"图表根据已保存的引用记录回溯计算，不是 Google Scholar 当天显示的数值。“仅已核实”按引用论文的发表日期计算；“含估算”还会参考网页、文件、出版信息和论文库记录中的日期。估算日期不表示论文在当天发表，也不表示当天新增了引用。",
      breakdown:'估算来源：网页或文件修改 {resource} 条 · 出版信息提交 {metadata} 条 · 上线、入库、录用等日期 {event} 条 · 仅知年月 {interval} 条 · 首次存档 {observed} 条 · 时间顺序校正 {chronology} 条。',
      precisionNote:"如果原始记录只写了年份或月份，就按这段时间的中点估算。没有可用日期时，按这批存档中最早保存到该记录的日期计入；这只说明最迟在那天已能看到记录。",
      ariaNote:"按已保存的引用记录回溯统计。“含估算”还参考来源日期、年份或月份的中点，以及这批存档中最早保存记录的日期。存档日期只说明最迟那天已能看到记录。估算不是发表日或 Scholar 收录日。用左右方向键查看每天的数值。",
      knownMonthNote:"CSV 将发表日与估算日分开列出，同时保留原始日期、能确认到的年、月或日、日期范围和估算方法。出版信息可能被重新提交到 Crossref，因此提交日期不一定表示论文或网页在当天修改。"
    },
    en:{
      modeLabel:'With estimates',
      axis:'Date (UTC)',
      sourceName:'Publication details submitted to Crossref (estimate)',
      note:"These charts are calculated from the citation records we have saved. They do not show Google Scholar’s totals on those dates. “Verified dates only” uses citing papers’ publication dates. “With estimates” also uses dates from webpages, files, publication records and research repositories. An estimated date does not establish when a paper was published or when a citation was added.",
      breakdown:'Estimate sources: {resource} webpage or file changes · {metadata} Crossref submissions · {event} online, repository and other recorded dates · {interval} year or month only · {observed} first saved observations · {chronology} chronology corrections.',
      precisionNote:"When the source record gives only a year or month, we use the midpoint of that period as an estimate. If no usable date is available, we use the date of the earliest saved copy of that record in this archive. This only shows that the record was visible by then.",
      ariaNote:"Retrospective counts from saved citation records. “With estimates” also uses source dates, year or month midpoints, and dates of the earliest saved copies in this archive. A saved copy only shows that the record was visible by that date. Estimates are not publication dates or Scholar indexing dates. Use the left and right arrow keys to inspect each day.",
      knownMonthNote:"The CSV keeps publication dates separate from estimates, with the original date, whether it is known to the year, month or day, its range and the estimation method. Publication details may be resubmitted to Crossref, so a submission date does not necessarily mean the paper or its webpage changed."
    }
  };
  function publicationCopy(en=false) {
    return publicationText[en ? 'en' : 'zh'];
  }
  function publicationBreakdown(ledger,en=false) {
    const coverage=ledger.coverage;
    const metadata=coverage.metadata_estimated_citations ?? 0;
    const resource=coverage.resource_estimated_citations ?? coverage.estimated_citations-metadata;
    return publicationCopy(en).breakdown
      .replace('{resource}',resource.toLocaleString('en-US'))
      .replace('{metadata}',metadata.toLocaleString('en-US'))
      .replace('{event}',(coverage.source_event_estimated_citations ?? 0).toLocaleString('en-US'))
      .replace('{interval}',(coverage.interval_estimated_citations ?? 0).toLocaleString('en-US'))
      .replace('{observed}',(coverage.observation_bound_citations ?? 0).toLocaleString('en-US'))
      .replace('{chronology}',(coverage.chronology_estimated_citations ?? 0).toLocaleString('en-US'));
  }
  function publicationSeries(ledger,mode=ledger.default_series || 'verified') {
    const daily=ledger.series?.[mode]?.daily || ledger.daily || [];
    return {
      citations:daily.map(row=>({date:row.date,value:row.total,kind:'publication'})),
      hindex:daily.map(row=>({date:row.date,value:row.h,kind:'publication'}))
    };
  }
  // Store only daily changes. Repeated dates and values are restored exactly on demand.
  function compactDaily(points) {
    const split=points.findIndex(point=>point.kind!=='publication');
    if (split>0 && points.slice(split).every(point=>point.kind==='snapshot')) {
      const history=compactDaily(points.slice(0,split));
      return history.format==='daily-changes-v1' ? {format:'citation-history-v1',history,observations:points.slice(split)} : points;
    }
    if (!points.length || points.some(point=>point.kind!=='publication')) return points;
    const start=Date.parse(points[0].date+'T00:00:00Z'),changes=[];
    for (let i=0;i<points.length;i++) {
      const point=points[i];
      if (point.date!==new Date(start+i*86400000).toISOString().slice(0,10) || !Number.isSafeInteger(point.value) || point.value<0) return points;
      if (!i || point.value!==points[i-1].value) changes.push([i,point.value]);
    }
    return {format:'daily-changes-v1',start:points[0].date,days:points.length,changes};
  }
  function expandDaily(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload?.format==='citation-history-v1') {
      if (payload.history?.format!=='daily-changes-v1' || !Array.isArray(payload.observations)) throw new TypeError('Invalid citation history');
      const history=expandDaily(payload.history);
      let previous=history.at(-1).date;
      for (const row of payload.observations) {
        if (row?.kind!=='snapshot' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
            !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0,10)!==row.date ||
            row.date<=previous || !Number.isSafeInteger(row.value) || row.value<0) throw new TypeError('Invalid citation observation');
        previous=row.date;
      }
      return [...history,...payload.observations];
    }
    if (!payload || payload.format!=='daily-changes-v1' || !Number.isSafeInteger(payload.days) ||
        payload.days<1 || payload.days>36600 || !/^\d{4}-\d{2}-\d{2}$/.test(payload.start) ||
        !Array.isArray(payload.changes) || !payload.changes.length) throw new TypeError('Invalid daily citation data');
    const start=Date.parse(payload.start+'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0,10)!==payload.start) throw new TypeError('Invalid citation date');
    let previous=-1;
    for (const change of payload.changes) {
      if (!Array.isArray(change) || change.length!==2 || !Number.isSafeInteger(change[0]) ||
          change[0]<=previous || change[0]>=payload.days || (previous===-1 && change[0]!==0) ||
          !Number.isSafeInteger(change[1]) || change[1]<0) throw new TypeError('Invalid citation change');
      previous=change[0];
    }
    let cursor=0;
    return Array.from({length:payload.days},(_,day)=>{
      if (payload.changes[cursor+1]?.[0]===day) cursor++;
      return {date:new Date(start+day*86400000).toISOString().slice(0,10),value:payload.changes[cursor][1],kind:'publication'};
    });
  }
  function publicationSummary(ledger,mode,en=false) {
    const coverage=ledger.coverage,format=value=>value.toLocaleString('en-US');
    if (mode==='estimated') {
      const remainder=coverage.unresolved_dates
        ? (en ? `${format(coverage.unresolved_dates)} undated` : `暂无日期 ${format(coverage.unresolved_dates)} 条`)
        : (en ? 'All saved records included' : '已纳入全部已保存记录');
      return en
        ? `${format(coverage.dated_citations)} with verified dates · ${format(coverage.estimated_citations)} with estimates · ${remainder}`
        : `已核实 ${format(coverage.dated_citations)} 条 · 估算 ${format(coverage.estimated_citations)} 条 · ${remainder}`;
    }
    return en
      ? `${format(coverage.dated_citations)} verified dates · ${format(coverage.listed_citations-coverage.dated_citations)} records excluded`
      : `${format(coverage.dated_citations)} 条已核实日期 · ${format(coverage.listed_citations-coverage.dated_citations)} 条未计入`;
  }
  function description(point,metric,en=false,basis='scholar',mode='verified') {
    const value=readout(point,metric,en);
    if (basis==='daily') return value+(en
      ? '. Earlier dates use saved citation records; recent values are daily Google Scholar observations. Use the arrow keys to explore.'
      : '。早期按引用记录回溯，近期从 Google Scholar 每日更新。用左右方向键查看各次记录。');
    if (basis==='publication' && mode==='estimated') return value+(en ? '. ' : '。')+publicationCopy(en).ariaNote;
    if (basis==='publication') return en
      ? value+'. Retrospective counts from saved citation records with verified publication dates. Use the arrow keys to inspect each day.'
      : value+'。仅使用已核实的发表日期，回溯统计已保存的引用记录。用左右方向键查看每天的数值。';
    return en
      ? value+'. Saved Google Scholar observations. Dates without an observation have no recorded value. Use the arrow keys to inspect the saved records.'
      : value+'。Google Scholar 已保存的记录。没有采集的日期保留为空。用左右方向键查看各次记录。';
  }
  return {segments,paths,steps,timeTicks,readout,publicationCopy,publicationBreakdown,publicationSeries,compactDaily,expandDaily,publicationSummary,description};
});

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
      note:'图表按已保存的引用记录回溯计算，不是 Google Scholar 当天显示的数值。已核实部分采用引用论文的发表日；缺少具体日期时，“含估算”会使用论文网页或文件的修改时间，或出版信息提交给 Crossref 的时间。这些时间可能早于或晚于发表，不代表新增引用发生在当天。',
      breakdown:'估算中，{resource} 条采用网页或文件的修改时间，{metadata} 条采用 Crossref 记录的最近一次出版信息提交时间。出版信息可能被重新提交，因此这个时间不一定对应论文或网页的修改。',
      ariaNote:'按引用论文已核实的发表日回溯统计。“含估算”还会使用网页或文件的修改时间，以及出版信息提交给 Crossref 的时间。这些估算不是发表日或 Scholar 收录日。用左右方向键查看每天的数值。',
      knownMonthNote:'只有年份或月份时，不将其补成某个发表日。'
    },
    en:{
      modeLabel:'With estimates',
      axis:'Date (UTC)',
      sourceName:'Publication details submitted to Crossref (estimate)',
      note:'These charts are reconstructed from saved citation records, not historical daily Google Scholar totals. Verified dates are citing papers’ publication dates. For papers without a verified publication day, “With estimates” uses webpage or file modification dates, or dates when publication details were last submitted to Crossref. These dates can fall before or after publication and do not establish when a citation was added.',
      breakdown:'Of the estimates, {resource} use webpage or file modification dates and {metadata} use the last recorded submission of publication details to Crossref. Submitting this information does not necessarily mean the paper or its webpage changed.',
      ariaNote:'Counts use citing papers’ verified publication dates. “With estimates” also uses webpage or file modification dates and dates when publication details were last submitted to Crossref. Estimates are not publication or Scholar indexing dates. Use the left and right arrow keys to inspect each day.',
      knownMonthNote:'Records with only a year or month are not assigned an arbitrary publication day.'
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
      .replace('{metadata}',metadata.toLocaleString('en-US'));
  }
  function publicationSeries(ledger,mode=ledger.default_series || 'verified') {
    const daily=ledger.series?.[mode]?.daily || ledger.daily || [];
    return {
      citations:daily.map(row=>({date:row.date,value:row.total,kind:'publication'})),
      hindex:daily.map(row=>({date:row.date,value:row.h,kind:'publication'}))
    };
  }
  function publicationSummary(ledger,mode,en=false) {
    const coverage=ledger.coverage,format=value=>value.toLocaleString('en-US');
    if (mode==='estimated') return en
      ? `${format(coverage.dated_citations)} with verified dates · ${format(coverage.estimated_citations)} with estimates · ${format(coverage.unresolved_dates)} undated`
      : `已核实 ${format(coverage.dated_citations)} 条 · 估算 ${format(coverage.estimated_citations)} 条 · 暂无日期 ${format(coverage.unresolved_dates)} 条`;
    return en
      ? `${format(coverage.dated_citations)} verified dates · ${format(coverage.listed_citations-coverage.dated_citations)} records excluded`
      : `${format(coverage.dated_citations)} 条已核实日期 · ${format(coverage.listed_citations-coverage.dated_citations)} 条未计入`;
  }
  function description(point,metric,en=false,basis='scholar',mode='verified') {
    const value=readout(point,metric,en);
    if (basis==='publication' && mode==='estimated') return value+(en ? '. ' : '。')+publicationCopy(en).ariaNote;
    if (basis==='publication') return en
      ? value+'. Retrospective counts from saved citation records with verified publication dates. Use the arrow keys to inspect each day.'
      : value+'。仅使用已核实的发表日期，回溯统计已保存的引用记录。用左右方向键查看每天的数值。';
    return en
      ? value+'. Saved Google Scholar observations. Dates without an observation have no recorded value. Use the arrow keys to inspect the saved records.'
      : value+'。Google Scholar 已保存的记录。没有采集的日期保留为空。用左右方向键查看各次记录。';
  }
  return {segments,paths,steps,timeTicks,readout,publicationCopy,publicationBreakdown,publicationSeries,publicationSummary,description};
});

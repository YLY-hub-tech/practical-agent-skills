'use strict';
// One public video per run. Only normalized comment fields are persisted.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const check = (ok, reason) => { if (!ok) throw Object.assign(new Error(reason), {reason}); };
const isID = s => typeof s === 'string' && /^\d{10,24}$/.test(s);
const integer = x => (typeof x === 'number' || typeof x === 'string' && /^\d+$/.test(x))
  && Number.isSafeInteger(Number(x)) && Number(x) >= 0 ? Number(x) : null;
const now = () => new Date().toISOString();
const digest = obj => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/,''));
function write(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data)+'\n', 'utf8');
  replaceJournal(tmp,file);
}
// Short-lived Windows readers may keep the destination locked. Never remove
// the previous snapshot and never request the network page again here.
function replaceJournal(tmp,file,rename=fs.renameSync,platform=process.platform) {
  for (let i=0;;i++) {
    try {return rename(tmp,file);}
    catch (e) {
      if (platform!=='win32' || !['EPERM','EBUSY','EACCES'].includes(e.code) || i===5)
        check(false,'journal-replace-failed');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**i);
    }
  }
}
function requestURL(id, parent, cursor, size) {
  check(isID(id) && (parent===null || isID(parent)), 'invalid-id');
  check(integer(cursor)===cursor && integer(size)===size && size>=1 && size<=50, 'invalid-page');
  const url = new URL(parent ? '/aweme/v2/web/comment/list/reply/' : '/aweme/v1/web/comment/list/', 'https://www.douyin.com');
  const target = parent ? {item_id:id, comment_id:parent} : {aweme_id:id};
  url.search = new URLSearchParams({device_platform:'webapp', aid:'6383', channel:'channel_pc_web',
    ...target, cursor:String(cursor), count:String(size), item_type:'0', cut_version:'1'});
  return url.href;
}
function clean(c, id, parent) {
  check(c && isID(c.cid), 'invalid-cid');
  check(c.aweme_id == null ? !!parent : c.aweme_id===id, 'wrong-video');
  if (parent && c.reply_id && String(c.reply_id)!=='0') check(c.reply_id===parent, 'wrong-thread');
  const text = typeof c.text==='string' ? c.text : '';
  const media = c.image_list?.length ? (text.trim()?'image_with_text':'image_only') : c.sticker?'sticker':'';
  const unix = integer(c.create_time);
  const to=c.reply_to_reply_id;
  return {cid:c.cid, parent_cid:parent, text, media, likes:integer(c.digg_count), unix,
    ...(parent ? {reply_to_cid:isID(to) && to!==parent && to!==c.cid ? to : null} : {}),
    ...(!parent ? {reply_count:integer(c.reply_comment_total)} : {})};
}
function decode(id, req, response) {
  if (response.status===429) check(false,'rate-limited');
  check(response.status===200,'http-failure');
  check(response.body?.trim(), 'empty-body');
  let obj;
  try { obj = JSON.parse(response.body); } catch { check(false,'non-json'); }
  check(integer(obj?.status_code)===0, 'business-status');
  const more = integer(obj.has_more), next = integer(obj.cursor);
  check((more===0||more===1) && (Array.isArray(obj.comments) || more===0&&obj.comments===null),'no-confirmed-list');
  check(!more || next!==null && next>req.from, 'cursor-stalled');
  check(!more || next-req.from<=req.size, 'cursor-jump');
  const rows=[];
  for (const c of obj.comments || []) {
    rows.push(clean(c,id,req.parent));
    if (!req.parent && Array.isArray(c.reply_comment)) {
      for (const sub of c.reply_comment) rows.push(clean(sub,id,c.cid));
    }
  }
  if (req.target) {
    for (const r of rows) if (r.cid===req.target) check(r.parent_cid===req.targetParent,'wrong-target-parent');
  }
  return {video_id:id,...req,received:now(),total:integer(obj.total),count:obj.comments?.length||0,
    more,next,rows};
}
function baselineMap(id, baseline) {
  if (!baseline) return new Map();
  check(baseline.video_id===id && Array.isArray(baseline.comments),'baseline-video');
  const old=new Map();
  for (const row of baseline.comments) {
    check(isID(row.cid) && !old.has(row.cid) && (row.parent_cid===null || isID(row.parent_cid)),'baseline-id');
    old.set(row.cid,row);
  }
  for (const r of old.values()) if (r.parent_cid) check(old.get(r.parent_cid)?.parent_cid===null,'orphan');
  return old;
}
// The optional overlap uses the same returned cursor with a smaller preceding page.
// The primary chain still reads its regular pages on BOTH sides of the boundary.
class Run {
  constructor(id, baseline, size, dual, gapsOnly) {
    this.gapsOnly=gapsOnly;
    this.skipped=new Set();
    this.changed=new Set();
    this.dual=dual;
    this.roots={profile:new Set(),guest:new Set()};
    this.id=id;this.old=baselineMap(id,baseline);this.size=size;
    this.items=new Map();this.index=new Map();
    this.jobs=new Set();this.traces=new Map();this.totals=[];this.pages=0;this.observed=0;
    this.references=new Map();this.legacy=new Set();this.lookups=[];
    for (const r of this.old.values()) this.note(r);
  }
  note(r) {
    const k=r.parent_cid;
    if (!k) {
      if (integer(r.reply_count)>0) this.jobs.add(r.cid);
      return;
    }
    this.jobs.add(k);
    if (!this.index.has(k)) this.index.set(k,new Set());
    this.index.get(k).add(r.cid);
  }
  merge(p) {
    const k=p.parent, key=(k||'top')+'/'+p.phase+(p.target?'/'+p.target:'');
    const t=this.traces.get(key) || {pages:0,seen:new Set(),more:1,next:0,duplicates:0,flat:0};
    check(p.video_id===this.id && t.more===1 && (p.more===1||p.more===0),'journal');
    if (k) check((this.items.get(k)||this.old.get(k))?.parent_cid===null,'orphan-thread');
    const incoming=new Map();
    let direct=0;
    for (const r of p.rows) {
      const c=r.cid, pid=r.parent_cid;
      check(isID(c) && (pid===null || isID(pid)) && (!k || pid===k),'journal-id');
      const existing=incoming.get(c)||this.items.get(c)||this.old.get(c);
      check(!existing||existing.parent_cid===pid,'parent-conflict');
      if (pid) check((incoming.get(pid)||this.items.get(pid)||this.old.get(pid))?.parent_cid===null,'orphan');
      if (c===p.target) check(pid===p.targetParent,'wrong-target-parent');
      if (k && isID(r.reply_to_cid)) {
        const to=r.reply_to_cid;
        check(!this.references.has(to)||this.references.get(to)===k,'reference-conflict');
      }
      if (pid===k) direct++;
      incoming.set(c,r);
    }
    check(direct===p.count,'row-count');
    if (p.target) this.lookups.push({target:p.target,parent_cid:p.targetParent,matched:incoming.has(p.target)});
    const before=t.seen.size;
    for (const r of p.rows) {
      this.observed++;
      const c=r.cid;
      if (r.parent_cid===k) {
        if (t.seen.has(c)) t.duplicates++;
        t.seen.add(c);
      }
      if (this.dual && !k && !r.parent_cid && !p.target)
        this.roots[p.phase.startsWith('guest-')?'guest':'profile'].add(c);
      const old=this.items.get(c);
      if (this.plan && old) {
        this.items.set(c,{...old,...r,text:r.text||old.text,media:r.media||old.media,
          unix:r.unix??old.unix,likes:r.likes??old.likes,
          ...(!r.parent_cid?{reply_count:r.reply_count??old.reply_count}:{})});
      } else if (!old || !old.text && r.text) this.items.set(c,r);
      if (k && p.phase==='list' && !Object.hasOwn(r,'reply_to_cid')) this.legacy.add(k);
      if (k && isID(r.reply_to_cid)) this.references.set(r.reply_to_cid,k);
      if (this.gapsOnly) {
        if (r.parent_cid && !this.old.has(c)) this.changed.add(r.parent_cid);
        if (!r.parent_cid && this.old.get(c)?.reply_count!==r.reply_count) this.changed.add(c);
      }
      this.note(r);
    }
    t.pages++; t.flat=t.seen.size===before ? t.flat+1 : 0;
    t.next=p.next;t.more=p.more;t.total=p.total;
    if (!k && p.total!==null && this.totals.at(-1)!==p.total) this.totals.push(p.total);
    this.pages++;this.traces.set(key,t);
  }
  async chain(parent, pull, prefix='') {
    const primary=(parent||'top')+'/'+prefix+'list';
    const size=parent ? 50 : this.size;
    let cursor=0, edge=null;
    while (true) {
      const p=await pull({parent,phase:prefix+'list',from:cursor,size});
      if (cursor<499 && p.next>=499 && p.more) edge=cursor;
      if (!p.more) break;
      check(this.traces.get(primary).flat<4,'no-progress');
      cursor=p.next;
    }
    const t=this.traces.get(primary);
    if (edge!==null && (t.duplicates || t.total>t.seen.size)) {
      const first=await pull({parent,phase:prefix+'overlap',from:edge,size:499-edge});
      if (first.more && first.next===499) await pull({parent,phase:prefix+'overlap',from:first.next,size:50});
    }
  }
  async recheckTop(pull, prefix='') {
    const main=this.traces.get('top/'+prefix+'list');
    if (!main.duplicates || main.next<=500 || main.total<=main.seen.size) return;
    // A regular page can advance from below 500 to e.g. 540 while the ranked
    // and chronological segments share IDs. Recheck only the unstable prefix.
    for (const size of [50,20]) {
      if (size===this.size) continue;
      const phase=prefix+'prefix-'+size;
      let from=0;
      while (from<=500) {
        const p=await pull({parent:null,phase,from,size});
        if (!p.more) break;
        check(this.traces.get('top/'+phase).flat<4,'no-progress');
        from=p.next;
      }
    }
  }
  async thread(pid,pull) {
    if (this.traces.has(pid+'/list')) return;
    const count=integer(this.items.get(pid)?.reply_count);
    if (this.gapsOnly && count>0 && !this.changed.has(pid) && this.index.get(pid)?.size===count) {
      this.skipped.add(pid);
      return;
    }
    this.skipped.delete(pid);
    await this.chain(pid,pull);
  }
  async locate(pull) {
    // Old journals lack reply references. Refresh only threads with a positive gap.
    for (const parent of this.legacy) {
      const t=this.traces.get(parent+'/list');
      if (!t || !(t.total>this.index.get(parent)?.size)) continue;
      let from=0;
      while (true) {
        const p=await pull({parent,phase:'references',from,size:50});
        if (!p.more) break;
        check(this.traces.get(parent+'/references').flat<4,'no-progress');
        from=p.next;
      }
    }
    // A single pass over explicit links. Never infer IDs from the numeric gaps.
    const targets=new Map();
    for (const r of this.items.values()) {
      const pid=r.parent_cid;
      if (pid && !this.items.has(pid) && this.old.get(pid)?.parent_cid===null) targets.set(pid,null);
    }
    for (const [target,parent] of this.references) {
      if (!this.items.has(target) && !this.old.has(target)) targets.set(target,parent);
    }
    for (const [target,targetParent] of targets) {
      if (!this.items.has(target))
        await pull({parent:null,phase:'locate',target,targetParent,from:0,size:20});
    }
    for (const pid of this.jobs) await this.thread(pid,pull);
  }
  saveWindows(dir) {
    if (!this.plan) return;
    write(path.join(dir,'time_series.json'),{video_id:this.id,plan:this.plan,windows:this.windows});
  }
  viewStats() {
    // Ordinary top-level lists, including overlap and alternate page sizes.
    // Directed lookups and replies must not inflate either session's coverage.
    const {profile,guest}=this.roots;
    const one=(own,other,phase)=>{
      const main=this.traces.get('top/'+phase);
      let unique=0, fresh=0;
      for (const id of own) if (!other.has(id)) {
        unique++;
        if (!this.old.has(id)) fresh++;
      }
      const suffix=phase.startsWith('guest-')?'guest-':'';
      const traces=this.plan ? Array.from({length:this.plan.rounds},(_,i)=>this.traces.get('top/'+suffix+'round-'+(i+1))) : [main];
      return {main_pages:traces.reduce((n,t)=>n+(t?.pages||0),0),ended:traces.every(t=>t?.more===0),
        reported:traces.filter(Boolean).at(-1)?.total??null,
        top:own.size,only:unique,new_only:fresh};
    };
    const a=one(profile,guest,'list'),b=one(guest,profile,'guest-list');
    return {profile:a,guest:b,shared:a.top-a.only,union:a.top+b.only};
  }
  summary(state, reason) {
    const current=[...this.items.values()];
    const fresh=current.filter(x=>!this.old.has(x.cid)), top=current.filter(x=>!x.parent_cid).length;
    const total=this.totals.at(-1)??null, union=this.old.size+fresh.length;
    const gaps=[],threads=[];
    for (const k of this.jobs) {
      if (this.plan && !this.items.has(k)) continue;
      const q=this.traces.get(k+'/list'), merged=this.index.get(k)?.size||0;
      const delta=q?.total==null?null:q.total-merged;
      if (delta) gaps.push(delta);
      threads.push({parent_cid:k,...(this.gapsOnly?{reused:this.skipped.has(k)}:{}),reported:q?.total??null,pages:q?.pages||0,ended:q?.more===0,
        primary_unique:q?.seen.size||0,duplicate_rows:q?.duplicates||0,merged,difference:delta});
    }
    return {video_id:this.id,state,reason,pages:this.pages,totals:this.totals,reported:total,
      ...(this.dual?{top_views:this.viewStats()}:{}),
      ...(this.gapsOnly?{reused_threads:this.skipped.size}:{}),
      ...(this.plan?{scope:'windows',windows_completed:this.windows.length,plan:this.plan}:{}),
      top_end:this.plan?this.windows.length===this.plan.rounds &&
        this.windows.every(w=>Object.values(w.views).every(v=>v.ended)):
        this.traces.get('top/list')?.more===0&&(!this.dual||this.traces.get('top/guest-list')?.more===0),
      threads:threads.length,ended:threads.filter(x=>x.ended).length,
      top,replies:current.length-top,unique:current.length,duplicate_rows:this.observed-current.length,
      baseline:this.old.size,new_top:fresh.filter(x=>!x.parent_cid).length,new_replies:fresh.filter(x=>x.parent_cid).length,
      merged:union,current_difference:total===null?null:total-current.length,
      merged_difference:total===null?null:total-union,threads_with_difference:gaps.length,
      lookups:this.lookups.length,matched_lookups:this.lookups.filter(x=>x.matched).length,
      platform_complete:null,updated:now(),thread_rows:threads};
  }
}

function exportRun(dir, run, state, reason) {
  const {thread_rows,...status}=run.summary(state,reason);
  const current=[...run.items.values()], added=current.filter(c=>!run.old.has(c.cid));
  const merged=new Map(run.old);
  for (const c of current) {
    const old=merged.get(c.cid);
    if (!old) merged.set(c.cid,c);
    else merged.set(c.cid,{...old,...c,text:c.text||old.text||'',media:c.media||old.media||'',
      likes:c.likes??old.likes??null,unix:c.unix??old.unix??null,
      ...(!c.parent_cid && c.reply_count==null && old.reply_count!=null ? {reply_count:old.reply_count} : {})});
  }
  for (const [file,rows] of [['comments_top',current.filter(c=>!c.parent_cid)],
      ['comments_replies',current.filter(c=>c.parent_cid)],['new_comments',added],['reply_audit',thread_rows]]) {
    write(path.join(dir,file+'.json'),rows);
  }
  write(path.join(dir,'lookup_audit.json'),run.lookups);
  write(path.join(dir,'archive.json'),{video_id:run.id,comments:[...merged.values()]});
  const markdown=['# '+run.id,'','本批次 '+status.unique+' 条记录，按评论 ID 去重。没有核实全量。',''];
  const children=new Map();
  for (const c of current) {
    if (!children.has(c.parent_cid)) children.set(c.parent_cid,[]);
    children.get(c.parent_cid).push(c);
  }
  const safe=t=>String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/[\r\n]+/g,' ').replace(/[\\!\[\]*_|\x60]/g,'\\$&');
  const line=c=>c.cid+'　'+safe(c.text||(c.media?'［媒体］':'［未读到正文］'));
  const roots=new Set([...(children.get(null)||[]).map(x=>x.cid),...[...children.keys()].filter(Boolean)]);
  for (const cid of roots) {
    markdown.push('- '+(run.items.has(cid)?line(run.items.get(cid)):cid+'（仅有历史父楼）'));
    for (const sub of children.get(cid)||[]) markdown.push('  - '+line(sub));
  }
  fs.writeFileSync(path.join(dir,'评论全文.md'),markdown.join('\n')+'\n','utf8');
  run.saveWindows(dir);
  write(path.join(dir,'capture_summary.json'),status);
  return status;
}

// Compare returned IDs, never infer the platform's ranking rule from a single response.
function compareOrder(before, after) {
  const a=new Set(before), b=new Set(after);
  const first=[...a].filter(id=>b.has(id)), second=[...b].filter(id=>a.has(id));
  return {common:first.length,entered:b.size-first.length,left:a.size-first.length,
    moved_common:first.filter((id,i)=>id!==second[i]).length,
    identical:before.length===after.length && before.every((id,i)=>id===after[i])};
}
function summarizeView(pages,previous) {
  const positions=new Map(previous?.pages.map(p=>[p.from,p]));
  const all=[], first=new Map(), slices=[];
  let timeRises=0,likeRises=0,last;
  for (const p of pages) {
    const top=p.rows.filter(c=>!c.parent_cid);
    const ids=top.map(c=>c.cid), prev=positions.get(p.from);
    const diff=prev && prev.size===p.size ? compareOrder(prev.ids,ids) : null;
    slices.push({seq:p.seq,received:p.received,from:p.from,size:p.size,next:p.next,
      total:p.total,more:p.more,ids,vs_previous:diff});
    for (const c of top) {
      all.push(c.cid);
      if (first.has(c.cid)) continue;
      if (last?.unix!=null && c.unix!=null && c.unix>last.unix) timeRises++;
      if (last?.likes!=null && c.likes!=null && c.likes>last.likes) likeRises++;
      first.set(c.cid,c);last=c;
    }
  }
  const ids=[...first.keys()];
  return {top:ids.length,duplicates:all.length-ids.length,ended:pages.at(-1).more===0,
    time_increases:timeRises,like_increases:likeRises,
    vs_previous:previous?compareOrder(previous.pages.flatMap(p=>p.ids),all):null,pages:slices};
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function sampleWindows(run,pull,previous,dir,wait,progress) {
  const {rounds,intervalSeconds,samplePages}=run.plan;
  const views=run.dual?['profile','guest']:[run.primary];
  for (let i=0;i<rounds;i++) {
    const prev=run.windows.at(-1);
    if (prev && run.pages>=previous) {
      const due=Date.parse(prev.finished)+1000*intervalSeconds;
      check(Number.isFinite(due) && due<=Date.now()+1000*intervalSeconds,'invalid-clock');
      while (Date.now()<due) {
        check(!fs.existsSync(path.join(dir,'STOP')),'user-stop');
        await wait(Math.min(1000,due-Date.now()));
      }
    }
    const before=new Set(run.items.keys());
    const firstSeq=run.pages+1;
    const window={round:i+1,views:{},new_top:0,new_previews:0,resume_pages:[]};
    for (const view of views) {
      const phase=(view==='guest'?'guest-':'')+'round-'+(i+1);
      let from=0;
      const pages=[];
      for (let j=0;j<samplePages;j++) {
        const p=await pull({parent:null,phase,from,size:run.size});
        check(Number.isFinite(Date.parse(p.received)),'journal-time');
        if (p.after_resume) window.resume_pages.push(p.seq);
        pages.push(p);
        if (!p.more) break;
        check(run.traces.get('top/'+phase).flat<4,'no-progress');
        from=p.next;
      }
      window.started??=pages[0].received;
      window.finished=pages.at(-1).received;
      window.views[view]=summarizeView(pages,prev?.views[view]);
    }
    window.span_ms=Date.parse(window.finished)-Date.parse(window.started);
    check(window.span_ms>=0,'journal-time');
    window.interrupted=window.resume_pages.some(seq=>seq!==firstSeq);
    for (const v of Object.values(window.views)) {
      if (window.interrupted) v.time_increases=v.like_increases=null;
      if (window.interrupted || prev?.interrupted) v.vs_previous=null;
    }
    for (const [id,row] of run.items) {
      if (!before.has(id) && !run.old.has(id))
        window[row.parent_cid?'new_previews':'new_top']++;
    }
    if (prev) check(Date.parse(window.started)-Date.parse(prev.finished)>=intervalSeconds*1000,'short-interval');
    run.windows.push(window);
    if (run.pages>=previous) {
      run.saveWindows(dir);
      progress('running');
    }
  }
  // A bounded revisit only inspects reply threads of parents seen in these windows.
  for (const pid of run.jobs) if (run.items.has(pid)) await run.thread(pid,pull);
}

async function collect({id,dir,baseline=null,size=50,resume=false,gapsOnly=false,dual=false,local=false,
    rounds,intervalSeconds,samplePages},request,wait=pause) {
  let plan=null;
  if (rounds!==undefined || intervalSeconds!==undefined || samplePages!==undefined) {
    if (samplePages===undefined) samplePages=11;
    check(Number.isInteger(rounds)&&rounds>=2&&rounds<=8 &&
      Number.isInteger(intervalSeconds)&&intervalSeconds>=30&&intervalSeconds<=86400 &&
      Number.isInteger(samplePages)&&samplePages>=1&&samplePages<=100,'invalid-window-plan');
    check(baseline?.comments?.length,'windows-require-baseline');
    plan={rounds,intervalSeconds,samplePages};
    gapsOnly=true;
  }
  check(!gapsOnly || baseline,'gaps-requires-baseline');
  check(!dual || local,'dual-requires-local-profile');
  check(isID(id) && integer(size)===size && size>=5 && size<=50,'invalid-options');
  const run=new Run(id,baseline,size,dual,gapsOnly), log=path.join(dir,'pages'), manifest=path.join(dir,'run.json');
  run.plan=plan;run.windows=[];run.primary=local?'profile':'guest';
  const options={version:1,...(plan?{plan}:{}),video_id:id,baseline:digest(baseline),size,local,...(dual?{dual:true}:{}),...(gapsOnly?{gapsOnly:true}:{})};
  if (resume) {
    check(fs.existsSync(manifest) && digest(read(manifest))===digest(options),'different-run');
  } else {
    fs.mkdirSync(dir,{recursive:true});
    check(fs.readdirSync(dir).length===0,'nonempty-directory');
    fs.mkdirSync(log);write(manifest,options);
  }
  const previous=fs.readdirSync(log).filter(x=>/^\d+\.json$/.test(x)).sort();
  const name=i=>String(i).padStart(6,'0')+'.json';
  check(previous.every((s,i)=>s===name(i+1)),'journal-gap');
  const progress=(state,reason=null)=>{
    const {thread_rows,...status}=run.summary(state,reason);
    write(path.join(dir,'progress.json'),status);
  };
  let retries=0;
  const recovered=new Map();
  const pull=async req=>{
    const seq=run.pages+1, location=path.join(log,name(seq));
    let page;
    if (seq<=previous.length) {
      page=read(location);
      check(page.seq===seq && Object.keys(req).every(k=>page[k]===req[k]) &&
        (!page.more||integer(page.next)===page.next&&page.next>req.from&&page.next-req.from<=req.size),'journal-mismatch');
    } else {
      check(!fs.existsSync(path.join(dir,'STOP')),'user-stop');
      const url=new URL(requestURL(id,req.parent,req.from,req.size));
      if (req.target) url.searchParams.set('insert_ids',req.target);
      const view=local && !req.phase.startsWith('guest-')?'profile':'guest';
      let response,retried=false,reloaded=false;
      try {
        response=await request(url.href,view);
      } catch (e) {
        // A single retry of the same read, only after a transient transport failure.
        const alternate=e.reason==='guest-alternate-empty' && view==='guest' && !req.parent && !req.target;
        const navigated=e.reason==='page-navigated' && view==='guest' && !req.parent && !req.target;
        if ((!plan && !dual) || (alternate ? (recovered.get(req.phase)||0)>=3 :
            retries>=3 || !navigated && !['fetch-failed','net::ERR_CONNECTION_RESET','net::ERR_NETWORK_CHANGED'].includes(e.reason))) throw e;
        progress('waiting-retry',e.reason);
        for (let i=0;i<10;i++) {
          await wait(1000);
          check(!fs.existsSync(path.join(dir,'STOP')),'user-stop');
        }
        response=await request(url.href,view,{reloadGuest:alternate,settleGuest:navigated});
        reloaded=alternate;
        retried=true;
      }
      page=decode(id,req,response);
      if (retried) page.after_retry=true;
      if (reloaded) page.guest_reloaded=true;
      if (view==='guest' && !req.parent && !req.target && ['main','alternate'].includes(response.route))
        page.guest_route=response.route;
      page.seq=seq;
      if (plan && previous.length && seq===previous.length+1) page.after_resume=true;
    }
    if (page.guest_reloaded) recovered.set(req.phase,(recovered.get(req.phase)||0)+1);
    else if (page.after_retry) retries++;
    run.merge(page);
    if (seq>previous.length) {write(location,page);progress('running');}
    return page;
  };
  try {
    if (plan) {
      await sampleWindows(run,pull,previous.length,dir,wait,progress);
    } else {
      await run.chain(null,pull);
      if (dual) {
        await run.chain(null,pull,'guest-');
        await run.recheckTop(pull);
        await run.recheckTop(pull,'guest-');
      }
      const parents=[...run.jobs].sort((a,b)=>{
        const count=k=>integer((run.items.get(k)||run.old.get(k))?.reply_count)||run.index.get(k)?.size||0;
        return count(b)-count(a);
      });
      for (const pid of parents) await run.thread(pid,pull);
      if (!dual) await run.recheckTop(pull);
      for (const pid of run.jobs) await run.thread(pid,pull);
      await run.locate(pull);
    }
    check(run.pages>=previous.length,'unused-journal');
    const result=exportRun(dir,run,'ended',null);
    progress('ended');return result;
  } catch(e) {
    if (run.pages>=previous.length) {
      exportRun(dir,run,'partial',e.reason||'transport-error');progress('partial',e.reason||'transport-error');
    }
    throw e;
  }
}

// A successful final XHR may follow a redirect. A denial is always terminal.
function responseStatus(prior,next) {
  if (prior===429 || next===429) return 429;
  if (prior>=400) return prior;
  return next;
}
function transferFailure(status,failure,message,guest) {
  if (status===429) return 'rate-limited';
  if (status>=300) return 'http-'+status;
  if (guest && /Execution context was destroyed/i.test(message)) return 'page-navigated';
  if (status!=null) return 'incomplete-response';
  if (failure) return failure;
  if (/Failed to fetch|NetworkError/i.test(message)) return 'fetch-failed';
  if (/Target .*closed|has been closed/i.test(message)) return 'closed-context';
  if (/Execution context was destroyed/i.test(message)) return 'page-navigated';
  if (/TimeoutError|timed out/i.test(message)) return 'timeout';
  return 'browser-evaluation-error';
}
function verificationVisible() {
  const selectors='[id*="captcha_container"],[id*="captcha-verify"],iframe[title*="验证"],iframe[src*="/captcha/"],[role="dialog"],[aria-modal="true"]';
  return Array.from(document.querySelectorAll(selectors)).some(node=>{
    const style=getComputedStyle(node);
    if (style.visibility==='hidden' || style.display==='none' || Number(style.opacity)===0 || !node.getClientRects().length) return false;
    if (node.tagName==='IFRAME' || /captcha/i.test(node.id)) return true;
    return /请完成(?:下列|安全|拼图)验证|拖动滑块完成验证|登录后才能查看评论/.test(node.innerText||'');
  });
}
async function checkPage(page,target) {
  check(page.url().split(/[?#]/)[0]===target,'wrong-page');
  check(!await page.evaluate(verificationVisible),'verification-required');
}

// Runs in the temporary guest page. Start on the video origin and never
// manually request an alternate host. Return only a route label, not the URL.
function guestListInPage({url,target}) {
  const expected=new URL(url);
  if (location.origin+location.pathname!==target || expected.origin!==location.origin ||
      expected.pathname!=='/aweme/v1/web/comment/list/' || expected.searchParams.has('insert_ids'))
    return {status:0,problem:'wrong-page'};
  return new Promise(resolve=>{
    const req=new XMLHttpRequest();
    req.open('GET',expected.pathname+expected.search,true);
    req.timeout=25000;
    req.ontimeout=()=>resolve({status:0,problem:'timeout'});
    req.onabort=()=>resolve({status:0,problem:'request-aborted'});
    req.onerror=()=>resolve({status:req.status,problem:'guest-network'});
    req.onload=()=>{
      let final;
      try {final=new URL(req.responseURL);} catch {return resolve({status:req.status,problem:'unknown-response'});}
      const route=final.origin===expected.origin?'main':final.origin==='https://www-hj.douyin.com'?'alternate':null;
      if (!route || final.pathname!==expected.pathname || final.username || final.password ||
          ['aweme_id','count','cursor'].some(k=>final.searchParams.getAll(k).length!==1 ||
              final.searchParams.get(k)!==expected.searchParams.get(k))) {
        return resolve({status:req.status,problem:'wrong-response'});
      }
      resolve({status:req.status,route,body:req.status===200?req.responseText:''});
    };
    req.send();
  });
}
function guestResult(raw,status=null,failure=null) {
  if (status===429) check(false,'rate-limited');
  if (status>=300) check(false,'http-failure');
  check(raw,'timeout');
  if (raw.status===429) check(false,'rate-limited');
  if (raw.status && raw.status!==200) check(false,'http-failure');
  if (raw.problem==='guest-network' && status==null && !raw.status &&
      ['net::ERR_CONNECTION_RESET','net::ERR_NETWORK_CHANGED'].includes(failure)) check(false,failure);
  if (raw.problem) check(false,raw.problem);
  check(raw.status===200 && ['main','alternate'].includes(raw.route),'unknown-response');
  if (raw.route==='alternate' && !raw.body?.trim()) check(false,'guest-alternate-empty');
  return raw;
}

async function main(args) {
  const [id,folder,...flags]=args;
  check(isID(id) && folder,'usage');
  const opt={id,dir:path.resolve(folder)};
  for (let i=0;i<flags.length;i++) {
    switch(flags[i]) {
      case '--baseline': opt.baseline=read(flags[++i]);break;
      case '--page-size':opt.size=integer(flags[++i]);break;
      case '--resume':opt.resume=true;break;
      case '--local-profile':opt.local=true;break;
      case '--dual':opt.dual=true;break;
      case '--rounds':opt.rounds=integer(flags[++i]);break;
      case '--interval-seconds':opt.intervalSeconds=integer(flags[++i]);break;
      case '--sample-pages':opt.samplePages=integer(flags[++i]);break;
      case '--gaps-only':opt.gapsOnly=true;break;
      default:check(false,'unknown-option');
    }
  }
  const target='https://www.douyin.com/video/'+id;
  const contexts=new Map(),pages=new Map();
  let last=0;
  try {
    const result=await collect(opt,async (url,view,{reloadGuest=false,settleGuest=false}={})=>{
      let page=pages.get(view);
      const endpoint=new URL(url);
      const guestList=view==='guest' && endpoint.pathname==='/aweme/v1/web/comment/list/' &&
        !endpoint.searchParams.has('insert_ids');
      if (settleGuest) {
        check(page && guestList && !page.isClosed(),'closed-context');
        await page.waitForLoadState('domcontentloaded',{timeout:15000});
        await checkPage(page,target);
      }
      if (reloadGuest) {
        check(guestList && page && page.url().split(/[?#]/)[0]===target,'wrong-page');
        await checkPage(page,target);
        check(!fs.existsSync(path.join(opt.dir,'STOP')),'user-stop');
        const result=await page.reload({waitUntil:'domcontentloaded',timeout:60000});
        check(result?.ok(),'navigation');
        await page.waitForTimeout(7000);
      }
      if (!page) {
        const persistent=view==='profile';
        const profile=path.join(process.env.LOCALAPPDATA||require('node:os').homedir(),'DouyinCommentsLocal','ChromeProfile');
        check(!persistent||fs.existsSync(profile),'missing-profile');
        const {chromium}=require('playwright');
        const ctx=await chromium.launchPersistentContext(persistent?profile:'',{channel:'chrome',headless:true,
          args:['--mute-audio'],acceptDownloads:false});
        contexts.set(view,ctx);
        page=ctx.pages()[0]||await ctx.newPage();
        pages.set(view,page);
        if (!persistent) {
          // Keep the player from competing with the comment list for bandwidth.
          await page.route('**/*',route=>route.request().resourceType()==='media' ?
            route.abort() : route.continue());
        }
        const landing=await page.goto(target,{waitUntil:'domcontentloaded',timeout:60000});
        check(landing?.ok(),'navigation');
        await page.waitForTimeout(7000);
      }
      await page.waitForTimeout(Math.max(0,(view==='guest'?2200:1200)-(Date.now()-last)));last=Date.now();
      let timer, failure=null, status=null;
      const ctx=contexts.get(view);
      const matches=req=>{
        const u=new URL(req.url());
        if (req.method()!=='GET'||u.pathname!==endpoint.pathname) return false;
        if (guestList) {
          return (u.origin===endpoint.origin || u.origin==='https://www-hj.douyin.com') &&
            ['aweme_id','count','cursor'].every(k=>u.searchParams.get(k)===endpoint.searchParams.get(k));
        }
        return u.origin===endpoint.origin && [...endpoint.searchParams].every(([k,v])=>u.searchParams.get(k)===v);
      };
      const observe=res=>{
        if (matches(res.request())) status=responseStatus(status,res.status());
      };
      const failed=req=>{
        if (matches(req)) failure=req.failure()?.errorText?.match(/^net::ERR_[A-Z0-9_]+$/)?.[0]||null;
      };
      ctx.on('requestfailed',failed);
      ctx.on('response',observe);
      try {
        check(!fs.existsSync(path.join(opt.dir,'STOP')),'user-stop');
        await checkPage(page,target);
        if (guestList) {
          const raw=await Promise.race([page.evaluate(guestListInPage,{url,target}),
            new Promise(resolve=>{timer=setTimeout(()=>resolve(null),28000)})]);
          await checkPage(page,target);
          // An XHR error resolves in-page. Allow time for a matching transport event.
          if (raw?.problem==='guest-network') await new Promise(resolve=>setTimeout(resolve,300));
          return guestResult(raw,status,failure);
        }
        const reply=await Promise.race([page.evaluate(async({url,target})=>{
          if (location.origin+location.pathname!==target || new URL(url).origin!==location.origin) return {status:0};
          const r=await fetch(url,{mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',
            signal:AbortSignal.timeout(25000),referrer:target,headers:{Accept:'application/json, text/plain, */*'}});
          return {status:r.status,body:r.ok?await r.text():''};
        },{url,target}),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),28000)})]);
        check(reply,'timeout');return reply;
      } catch (e) {
        if (e.reason) throw e;
        // Browser events sometimes arrive immediately after the rejected promise.
        await new Promise(resolve=>setTimeout(resolve,300));
        check(false,transferFailure(status,failure,String(e?.message||''),guestList));
      } finally {clearTimeout(timer);ctx.off('requestfailed',failed);ctx.off('response',observe);}
    });
    console.log(JSON.stringify(result));
  } finally {await Promise.all([...contexts.values()].map(ctx=>ctx.close()));}
}
module.exports={collect,decode,requestURL,baselineMap,compareOrder,guestListInPage,guestResult,responseStatus,transferFailure,checkPage,verificationVisible,replaceJournal};
if(require.main===module)main(process.argv.slice(2)).catch(e=>{
  console.error(e.reason||'browser-or-file-error');process.exitCode=1;
});

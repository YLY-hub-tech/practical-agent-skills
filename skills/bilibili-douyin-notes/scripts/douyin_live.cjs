// SPDX-License-Identifier: MIT
// Read one rendered Douyin page. No storage inspection, private endpoints or session import.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const iso = () => new Date().toISOString();
const filename = n => 'dom_' + String(n).padStart(6, '0') + '.json';
function write(file, obj) {
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(obj) + '\n');
  fs.renameSync(temp, file);
}

// Runs only against rendered elements. For each top-level comment read its own fields first.
function inspect(arg) {
  const id=typeof arg==='string'?arg:arg.id;
  const focus=typeof arg==='string'?null:arg.focus;
  const tailOnly=typeof arg==='object' && arg.tail===true;
  if (location.hostname !== 'www.douyin.com' || location.pathname !== '/video/' + id)
    return {gate:'changed-video'};
  const sel = '[data-e2e="comment-item"]', list = document.querySelector('[data-e2e="comment-list"]');
  const shown = n => !!n?.getClientRects().length && !n.closest('[hidden],[aria-hidden="true"]');
  const label = n => n?.innerText?.trim() || '';
  const gate = document.querySelector('[id*="captcha_container"], iframe[title*="验证"]');
  if (shown(gate)) return {gate:'captcha'};
  const pageText=document.body?.innerText||'';
  const prompt=/登录后免费畅享|扫码登录.{0,15}验证码登录|请使用抖音扫码登录/.test(pageText);
  if (/请完成下列验证|请完成安全验证|请完成拼图验证/.test(pageText))return {gate:'captcha'};
  if (!list) return {gate:prompt?'login':'loading',title:document.title.slice(0,60),wait:pageText.match(/视频数据加载中|安全验证|页面不存在|加载失败|网络异常|请先登录|请完成验证|登录后查看更多|刷新重试/)?.[0]};
  const cover=[...list.querySelectorAll('button')].some(n => shown(n) && /^(立即登录|登录|登录查看更多)$/.test(label(n)));
  const login = prompt || cover;
  const pageTitle = document.querySelector('h1');
  const text = document.body.innerText;
  const m = text.match(/(?:^|\n)(?:[\d.,万亿]+|赞)\s*\n([\d.,万亿]+)\s*\n(?:[\d.,万亿]+|收藏)\s*\n(?:[\d.,万亿]+|分享)\s*\n举报/);
  const counter = m?.[1] || label(document.querySelector('[data-e2e="feed-comment-icon"]'));
  // Keep the queue from the whole visible page, but parse only the changed
  // thread between full checkpoints. Never use the row position as identity.
  const candidate=focus && document.getElementById('tooltip_'+focus)?.closest(sel);
  const thread=candidate && list.contains(candidate) && !candidate.parentElement.closest(sel) && shown(candidate) ? candidate : null;
  const nodes=thread?[thread,...thread.querySelectorAll(sel)]:[...list.querySelectorAll(sel)];
  const tops=thread?[]:nodes.filter(el=>!el.parentElement.closest(sel));
  // Only shortcut scans where the previously saved tail anchor is still present.
  // Full reads at boundaries catch reorders, new replies and late image loads.
  const anchor=tailOnly&&arg.anchor&&document.getElementById('tooltip_'+arg.anchor)?.closest(sel);
  const anchorIndex=anchor?tops.indexOf(anchor):-1;
  const tailStart=anchorIndex>=0 ? Math.max(0,anchorIndex-3) : 0;
  const all=(tailStart ? nodes.slice(nodes.indexOf(tops[tailStart])) : nodes).filter(shown);
  const ids = new Map(), rows = [], actions = [], skipped = [];
  function bodyText(el) {
    if (el.nodeType === 3) return el.textContent;
    if (el.nodeType !== 1 || el.hidden || el.getAttribute('aria-hidden') === 'true') return '';
    if (el.tagName === 'IMG') return el.getAttribute('alt') || '[图片未识别]';
    if (el.tagName === 'BR') return '\n';
    return Array.from(el.childNodes,bodyText).join('');
  }
  for (const el of all) {
    const own = s => [...el.querySelectorAll(s)].find(n => n.closest(sel) === el);
    const cid = own('[id^="tooltip_"]')?.id.slice(8);
    const parent = el.parentElement.closest(sel);
    const body = own('.FduGc_lz > .Sh1Da424');
    const bodyValue = body ? bodyText(body).trim() : '';
    const attachment=own('.FduGc_lz .RDy3JwM0 img');
    const picture=shown(attachment) && attachment.getBoundingClientRect().width>0 && attachment.getBoundingClientRect().height>0;
    const placeholder=!!attachment && !bodyValue && !picture;
    const t = bodyValue || (picture?'[纯图片评论，未识别图像内容]':placeholder?'[图片占位，未显示图像]':'');
    if (!cid || !/^\d+$/.test(cid) || !t || (parent && !ids.has(parent))) {
      skipped.push(cid || 'unknown'); continue;
    }
    const row = {cid, text:t, time_text:label(own('.VAQA49VP')), likes_text:label(own('.VpA2NKl1')),
      author:label(own('.comment-item-info-wrap a'))};
    if(picture)row.media=bodyValue?'image_with_text':'image_only';
    if(placeholder)row.media='image_placeholder';
    if (parent) {
      ids.get(parent).replies.push(row);
      ids.set(el,ids.get(parent));
    } else {
      row.replies=[]; rows.push(row); ids.set(el,row);
    }
  }
  const buttons = [...list.querySelectorAll('button')];
  buttons.forEach((b,index) => {
    const text = label(b);
    if (shown(b) && /^(展开\s*\d+\s*条回复|展开更多(?:回复)?|更多回复)$/.test(text)) {
      let top=b.closest(sel);
      while(top?.parentElement.closest(sel))top=top.parentElement.closest(sel);
      if(tailStart && top && !ids.has(top))return;
      const parent_cid = ids.get(top)?.cid || (thread && top?.querySelector('[id^="tooltip_"]')?.id.slice(8)) || '';
      actions.push({parent_cid,text,index});
    }
  });
  const tail = label(list).split('\n').at(-1).trim();
  const bottom=/^(暂时没有更多.*|已经到底.*|没有更多评论.*|到底了.*|已显示全部评论.*|没有更多了.*)$/.test(tail);
  return {gate:login?'login':null, partial:!!thread||!!tailStart,cover,prompt,rows, actions, skipped, counter,
    topNodes:thread?null:tops.length,anchor:rows.at(-1)?.cid,bottom,terminalLabel:bottom?tail.slice(0,35):'',
    loading:tail.endsWith('加载中'), title:label(pageTitle)||document.title,
    time: text.match(/发布时间[：:]\s*[\d-]+\s+[\d:]+/)?.[0] || ''};
}

class Journal {
  constructor(dir,id) {
    this.dir=dir; this.id=id; this.raw=path.join(dir,'raw');
    fs.mkdirSync(this.raw,{recursive:true});
    this.seq=0; this.items=new Map(); this.pending=new Map(); this.skips=new Set();
    this.media=new Map();this.terminal='';
    this.counts=[]; this.start=iso(); this.attempts=0; this.times=[]; this.scrolls=0;
    for (const f of fs.readdirSync(this.raw).filter(x=>/^dom_\d+\.json$/.test(x)).sort()) {
      const b=JSON.parse(fs.readFileSync(path.join(this.raw,f),'utf8'));
      if (b.video_id!==id || b.schema!=='dyc-dom-v1' || f!==filename(++this.seq)) throw Error('Mismatched checkpoint');
      this.apply(b); if (this.seq===1) this.start=b.at;
    }
  }
  apply(batch) {
    if(batch.terminal_label)this.terminal=batch.terminal_label;
    for (const row of batch.comments) {
      for(const item of [row,...row.replies]){
        if(item.media && (item.media!=='image_placeholder'||!this.media.has(item.cid)))this.media.set(item.cid,item.media);
      }
      for (const [cid,pid] of [[row.cid,null],...row.replies.map(x=>[x.cid,row.cid])]) {
        if (this.items.has(cid) && this.items.get(cid)!==pid) throw Error('Conflicting parent for '+cid);
        this.items.set(cid,pid);
      }
      this.pending.delete(row.cid);
    }
    for (const a of batch.unexpanded) this.pending.set(a.parent_cid,a.text);
    for (const s of batch.skipped || []) if (!this.items.has(s)) this.skips.add(s);
    for (const s of this.skips) if(this.items.has(s))this.skips.delete(s);
    if (batch.page_count_text && this.counts.at(-1)?.value!==batch.page_count_text)
      this.counts.push({at:batch.at,value:batch.page_count_text});
  }
  save(s,force=false) {
    if (!s.rows?.length) return;
    const active=new Map(s.actions.map(a=>[a.parent_cid,a.text]));
    const comments=[];
    for (const c of s.rows) {
      if (this.items.has(c.cid) && this.items.get(c.cid)!==null) throw Error('Role changed: '+c.cid);
      for(const r of c.replies) {
        if(this.items.has(r.cid)&&this.items.get(r.cid)!==c.cid)throw Error('Conflicting parent for '+r.cid);
      }
      const upgrade=x=>this.media.get(x.cid)==='image_placeholder' && x.media==='image_only';
      const replies=c.replies.filter(x=>!this.items.has(x.cid)||upgrade(x));
      if (!this.items.has(c.cid)||upgrade(c)||replies.length||active.get(c.cid)!==this.pending.get(c.cid)){
        const copy={...c,replies};
        if(this.media.get(c.cid)==='image_only'&&c.media==='image_placeholder'){
          copy.media='image_only';copy.text='[纯图片评论，未识别图像内容]';
        }
        comments.push(copy);
      }
    }
    const freshSkips=s.skipped.filter(x=>!this.skips.has(x)&&!this.items.has(x));
    if (!force && !comments.length && !freshSkips.length && (!s.counter || s.counter===this.counts.at(-1)?.value)) return;
    const changed = new Set(comments.map(x=>x.cid));
    const b={schema:'dyc-dom-v1',mode:'browser-ui',video_id:this.id,at:iso(),comments,skipped:freshSkips,
      terminal_label:s.terminalLabel||'',has_more:false,page_count_text:s.counter,unexpanded:s.actions.filter(a=>!a.parent_cid||changed.has(a.parent_cid))};
    this.apply(b);
    write(path.join(this.raw,filename(++this.seq)),b);
    this.status('running');
  }
  status(reason,extra={}) {
    const first=[...this.items.values()].filter(x=>x===null).length;
    const sorted=[...this.times].sort((a,b)=>a-b);
    const out={video_id:this.id,started:this.start,at:iso(),reason,batches:this.seq,top:first,
      replies:this.items.size-first,unique:this.items.size,pending:this.pending.size,skipped_ids:this.skips.size,
      image_only:[...this.media.values()].filter(x=>x==='image_only').length,
      placeholders:[...this.media.values()].filter(x=>x==='image_placeholder').length,
      terminal:this.terminal,counts:this.counts,clicks:this.attempts,scrolls:this.scrolls,click_to_update_median_ms:sorted[Math.floor(sorted.length/2)]??null,...extra};
    write(path.join(this.dir,'progress.json'),out);
    if(reason!=='running'||this.seq%30===1) console.log(JSON.stringify(out));
  }
}

// A lazy attachment may only acquire a size when scrolled into view.
// Only revisit already identified rows, once each, with a bounded time budget.
async function reviewImages(page,j,read,stopped) {
  const until=Date.now()+18000;
  const report={attempted:0,confirmed:0,gate:null};
  for(const [cid,kind] of j.media) {
    if(kind!=='image_placeholder'||!/^\d+$/.test(cid))continue;
    if(stopped()){report.gate='stopped';break}
    if(report.attempted>=12||Date.now()>=until)break;
    const parent=j.items.get(cid)||cid;
    const before=await read(parent);
    if(before.gate){report.gate=before.gate;break}
    const row=before.rows?.find(c=>c.cid===parent);
    if(!row)continue;
    const item=cid===parent?row:row.replies.find(r=>r.cid===cid);
    if(!item)continue;
    report.attempted++;
    if(item.media==='image_only') {
      j.save(before);
    } else {
      const element=page.locator('[data-e2e="comment-list"] [id="tooltip_'+cid+'"]');
      try {await element.scrollIntoViewIfNeeded({timeout:1600})}
      catch(e){if(/Timeout|not attached/.test(e.message))continue;throw e}
      await sleep(650);
      const after=await read(parent);
      if(after.gate){report.gate=after.gate;break}
      j.save(after);
    }
    if(j.media.get(cid)==='image_only')report.confirmed++;
  }
  return report;
}

async function run(page,id,dir,waitSeconds=0) {
  const url='https://www.douyin.com/video/'+id;
  const snap=focus=>page.evaluate(inspect,focus && typeof focus==='object'?{id,...focus}:focus?{id,focus}:id);
  const read=async focus=>{try{return await snap(focus)}catch(e){if(e.message.includes('context was destroyed'))return {gate:'loading'};throw e}};
  async function ready() {
    await page.goto(url,{waitUntil:'commit',timeout:75000});
    const until=Date.now()+125000;
    let last='',loginAt=0;
    while (Date.now()<until) {
      const s=await read();
      const hint=JSON.stringify([s.gate,s.title,s.wait,s.rows?.length,s.skipped?.length,s.counter]);
      if (hint!==last) { console.log(iso(),hint); last=hint; }
      if(s.gate==='login'&&!loginAt)loginAt=Date.now();
      if (s.rows?.length || s.gate==='captcha' || s.gate==='changed-video' || (s.gate==='login'&&Date.now()-loginAt>5000)) return s;
      await sleep(750);
    }
    throw Error('No readable comment list before timeout');
  }
  let s=await ready().catch(async e=>{
    if(e.message.includes('No readable'))return ready();
    throw e;
  });
  if (s.gate==='changed-video') s=await ready();
  if (s.gate==='login'||s.gate==='captcha') {
    const guest=new Journal(path.join(dir,'guest'),id);
    guest.save(s,true); guest.status(s.gate);
    if (!waitSeconds) return;
    console.log('WAITING_FOR_USER_LOGIN');
    const until=Date.now()+waitSeconds*1000;
    let lastGate='',revisited=false;
    while (Date.now()<until) {
      await sleep(1800);
      if (page.isClosed()||fs.existsSync(path.join(dir,'STOP'))) return;
      s=await read();
      const gc=JSON.stringify([s.gate,s.prompt,s.cover,s.rows?.length]);
      if(gc!==lastGate){console.log('VIEW',gc);lastGate=gc}
      if (s.gate==='changed-video') {
        console.log('VIDEO_CHANGED');
        if(revisited)return;
        revisited=true;
        s=await ready();
        if(s.gate==='changed-video')return;
      }
      if(s.gate==='login'&&s.rows?.length&&!guest.seq) {guest.save(s,true);guest.status('login')}
      if (s.rows?.length&&!s.gate) {
        await sleep(1400); s=await read();
        if(s.rows?.length&&!s.gate) {
          if (!s.bottom && s.rows.length<=5 && guest.seq) {
            await sleep(1200);
            s=await read();
          }
          if (s.rows?.length&&!s.gate) break;
        }
      }
    }
    if(s.gate || !s.rows?.length) return;
  }
  const j=new Journal(path.join(dir,'capture'),id);
  const main=page.locator('[data-e2e="comment-list"]');
  const failures=new Map(), done=new Set();
  let lastTop=0,empty=0,stalls=0,reason='tool-error', phase='list';
  try {
    if (s.gate){j.status(s.gate);return}
    j.save(s,true);
    write(path.join(j.dir,'source.json'),{url,title:s.title,time:s.time,sort:'页面默认',captured_at:iso()});
    while(true) {
      if (s.gate){reason=s.gate;break}
      if (fs.existsSync(path.join(dir,'STOP'))){reason='stopped';break}
      const size=s.topNodes??(s.partial?0:s.rows.length);
      if (size>lastTop) {lastTop=size;empty=0}
      if (phase==='list' && (s.bottom || empty>=3)) {
        if(s.partial) {s=await read();j.save(s,true);continue}
        write(path.join(j.dir,'list-checkpoint.json'),{at:iso(),seen:j.items.size,topNodes:size,visible_bottom:s.bottom,terminal:s.terminalLabel,skipped:j.skips.size,pending:j.pending.size});
        phase='replies';
      }
      const a=phase==='replies' && s.actions.find(a=>a.parent_cid && !done.has(a.parent_cid) && (failures.get(a.parent_cid)||0)<2);
      if (phase==='replies'&&!a) {
        if (s.partial) {s=await read(); j.save(s);continue}
        if (!s.bottom && empty<3) {phase='list'; continue}
        reason=s.bottom && !j.pending.size && !j.skips.size?'bottom':'no-new';break;
      }
      const before=size, n=j.items.size, t=Date.now();
      if (a) {
        const b=main.locator('button').nth(a.index);
        const valid=await b.evaluate((e,x)=>{
          const top=e.closest('[data-e2e="comment-item"]');
          return e.innerText.trim()===x.text && top?.querySelector('[id^="tooltip_"]')?.id==='tooltip_'+x.parent_cid;
        },a,{timeout:2500}).catch(()=>false);
        if(valid) {
          j.attempts++;
          try {await b.click({timeout:3500})} catch(e) {
            if(!/Timeout|not attached/.test(e.message)) throw e;
            if(/登录|login|captcha/.test(e.message)){reason='login-or-verification';break}
          }
        }
      } else {
        j.scrolls++;
        const last=main.locator('[data-e2e="comment-item"]').last();
        await last.scrollIntoViewIfNeeded({timeout:4000});
        const box=await last.boundingBox();
        if (box) {
          await page.mouse.move(Math.max(30,box.x+40),Math.max(110,Math.min(750,box.y+25)));
          if(empty) {await page.mouse.wheel(0,-520);await sleep(350)}
          await page.mouse.wheel(0,1550);
        }
      }
      const until=Date.now()+(a?4800:6500);
      const oldReplies=a?s.rows.find(c=>c.cid===a.parent_cid)?.replies.length ??
        [...j.items.values()].filter(p=>p===a.parent_cid).length:0;
      const focus=a?(j.attempts%25!==0?a.parent_cid:null):
        (s.anchor && j.scrolls%25!==0 && !empty ? {tail:true,anchor:s.anchor}:null);
      do {
        await sleep(350); s=await read(focus);
        if(s.gate||s.bottom&&!a||(s.topNodes??s.rows.length)>before&&!a||a&&s.rows.find(c=>c.cid===a.parent_cid)?.replies.length>oldReplies) break;
      } while(Date.now()<until);
      if(s.gate) {reason=s.gate;break}
      j.save(s);
      if (a) {
        if (j.items.size>n) {j.times.push(Date.now()-t);stalls=0;failures.delete(a.parent_cid)}
        else if (!s.actions.some(x=>x.parent_cid===a.parent_cid)&&s.rows.some(c=>c.cid===a.parent_cid)) {stalls=0}
        else {failures.set(a.parent_cid,(failures.get(a.parent_cid)||0)+1);stalls++}
        if (!s.actions.some(x=>x.parent_cid===a.parent_cid)&&s.rows.some(c=>c.cid===a.parent_cid))done.add(a.parent_cid);
        if (stalls>=3){reason='no-new';break}
      } else if((s.topNodes??s.rows.length)<=before && j.items.size===n) empty++;
      await sleep(Math.max(0,1100-(Date.now()-t)));
    }
    if (s.partial&&!s.gate) s=await read();
    j.save(s,true);
    let image_review=null;
    if(!s.gate && ['no-new','bottom'].includes(reason) && [...j.media.values()].includes('image_placeholder')){
      image_review=await reviewImages(page,j,read,()=>fs.existsSync(path.join(dir,'STOP')));
      if(image_review.gate)reason=image_review.gate;
      else {
        s=await read();j.save(s,true);
        if(s.gate)reason=s.gate;
        else if(reason==='bottom' && (!s.bottom||j.pending.size||j.skips.size))reason='no-new';
      }
    }
    j.status(reason,{visible_bottom:!!s.bottom,image_review,main_stalls:empty,reply_stalls:stalls,
      unmatched_controls:[...j.pending].map(([parent_cid,text])=>({parent_cid,text,failed_attempts:failures.get(parent_cid)||0}))});
  } catch(e) { j.status('tool-error',{error:e.name}); throw e; }
}

module.exports={Journal,inspect,run,reviewImages};
if(require.main===module) (async()=>{
  const [id,folder,wait='0',mode='--temporary']=process.argv.slice(2);
  if(!['--temporary','--local-profile'].includes(mode))throw Error('Unknown profile mode');
  if(!/^\d+$/.test(id)||!folder||!/^\d+$/.test(wait)) throw Error('Usage: node douyin_live.cjs VIDEO_ID NEW_DIR [LOGIN_WAIT_SECONDS]');
  const dir=path.resolve(folder);
  fs.mkdirSync(dir,{recursive:true});
  if(fs.readdirSync(dir).length) throw Error('Use a new empty directory for each browser session.');
  const {chromium}=require('playwright');
  const profile=path.join(process.env.LOCALAPPDATA||require('node:os').homedir(),'DouyinCommentsLocal','ChromeProfile');
  const opts={channel:'chrome',headless:false,args:['--mute-audio'],viewport:{width:1350,height:880}};
  const browser=await chromium.launchPersistentContext(mode==='--local-profile'?profile:'',opts);
  try {
    const page=browser.pages()[0]||await browser.newPage();
    await run(page,id,dir,Number(wait));
  }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.message.split('\n')[0].slice(0,160));process.exitCode=1});

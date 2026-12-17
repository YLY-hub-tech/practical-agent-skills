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
  const all = (thread?[thread,...thread.querySelectorAll(sel)]:[...list.querySelectorAll(sel)]).filter(shown);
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
    const attachment=own('.RDy3JwM0 img');
    const picture=shown(attachment) && attachment.getBoundingClientRect().width>0;
    const t = bodyValue || (picture?'[纯图片评论，未识别图像内容]':'');
    if (!cid || !/^\d+$/.test(cid) || !t || (parent && !ids.has(parent))) {
      skipped.push(cid || 'unknown'); continue;
    }
    const row = {cid, text:t, time_text:label(own('.VAQA49VP')), likes_text:label(own('.VpA2NKl1')),
      author:label(own('.comment-item-info-wrap a'))};
    if(picture)row.media=bodyValue?'image_with_text':'image_only';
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
      const parent_cid = ids.get(top)?.cid || (thread && top?.querySelector('[id^="tooltip_"]')?.id.slice(8)) || '';
      actions.push({parent_cid,text,index});
    }
  });
  const tail = label(list).split('\n').slice(-3).join(' ');
  return {gate:login?'login':null, partial:!!thread,cover,prompt,rows, actions, skipped, counter,
    bottom:/暂时没有更多|已经到底|没有更多评论|到底了|已显示全部评论/.test(tail),
    loading:tail.endsWith('加载中'), title:label(pageTitle)||document.title,
    time: text.match(/发布时间[：:]\s*[\d-]+\s+[\d:]+/)?.[0] || ''};
}

class Journal {
  constructor(dir,id) {
    this.dir=dir; this.id=id; this.raw=path.join(dir,'raw');
    fs.mkdirSync(this.raw,{recursive:true});
    this.seq=0; this.items=new Map(); this.pending=new Map(); this.skips=new Set();
    this.counts=[]; this.start=iso(); this.attempts=0; this.times=[]; this.scrolls=0;
    for (const f of fs.readdirSync(this.raw).filter(x=>/^dom_\d+\.json$/.test(x)).sort()) {
      const b=JSON.parse(fs.readFileSync(path.join(this.raw,f),'utf8'));
      if (b.video_id!==id || b.schema!=='dyc-dom-v1' || f!==filename(++this.seq)) throw Error('Mismatched checkpoint');
      this.apply(b); if (this.seq===1) this.start=b.at;
    }
  }
  apply(batch) {
    for (const row of batch.comments) {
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
      const replies=c.replies.filter(x=>!this.items.has(x.cid));
      if (!this.items.has(c.cid)||replies.length||active.get(c.cid)!==this.pending.get(c.cid))
        comments.push({...c,replies});
    }
    const freshSkips=s.skipped.filter(x=>!this.skips.has(x)&&!this.items.has(x));
    if (!force && !comments.length && !freshSkips.length && (!s.counter || s.counter===this.counts.at(-1)?.value)) return;
    const changed = new Set(comments.map(x=>x.cid));
    const b={schema:'dyc-dom-v1',mode:'browser-ui',video_id:this.id,at:iso(),comments,skipped:freshSkips,
      has_more:false,page_count_text:s.counter,unexpanded:s.actions.filter(a=>!a.parent_cid||changed.has(a.parent_cid))};
    this.apply(b);
    write(path.join(this.raw,filename(++this.seq)),b);
    this.status('running');
  }
  status(reason,extra={}) {
    const first=[...this.items.values()].filter(x=>x===null).length;
    const sorted=[...this.times].sort((a,b)=>a-b);
    const out={video_id:this.id,started:this.start,at:iso(),reason,batches:this.seq,top:first,
      replies:this.items.size-first,unique:this.items.size,pending:this.pending.size,skipped_ids:this.skips.size,
      counts:this.counts,clicks:this.attempts,scrolls:this.scrolls,click_to_update_median_ms:sorted[Math.floor(sorted.length/2)]??null,...extra};
    write(path.join(this.dir,'progress.json'),out);
    if(reason!=='running'||this.seq%30===1) console.log(JSON.stringify(out));
  }
}

async function run(page,id,dir,waitSeconds=0) {
  const url='https://www.douyin.com/video/'+id;
  const snap=focus=>page.evaluate(inspect,focus?{id,focus}:id);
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
      if (!s.partial && s.rows.length>lastTop) {lastTop=s.rows.length;empty=0}
      if (phase==='list' && (s.bottom || empty>=3)) phase='replies';
      const a=phase==='replies' && s.actions.find(a=>a.parent_cid && !done.has(a.parent_cid) && (failures.get(a.parent_cid)||0)<2);
      if (phase==='replies'&&!a) {
        if (s.partial) {s=await read(); j.save(s);continue}
        if (!s.bottom && empty<3) {phase='list'; continue}
        reason=s.bottom && !j.pending.size && !j.skips.size?'bottom':'no-new';break;
      }
      const before=s.rows.length, n=j.items.size, t=Date.now();
      if (a) {
        const b=main.locator('button').nth(a.index);
        const valid=await b.evaluate((e,x)=>{
          const top=e.closest('[data-e2e="comment-item"]');
          return e.innerText.trim()===x.text && top?.querySelector('[id^="tooltip_"]')?.id==='tooltip_'+x.parent_cid;
        },a).catch(()=>false);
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
      const focus=a&&j.attempts%25!==0?a.parent_cid:null;
      do {
        await sleep(350); s=await read(focus);
        if(s.gate||s.bottom&&!a||s.rows.length>before&&!a||a&&s.rows.find(c=>c.cid===a.parent_cid)?.replies.length>oldReplies) break;
      } while(Date.now()<until);
      if(s.gate) {reason=s.gate;break}
      j.save(s);
      if (a) {
        if (j.items.size>n) {j.times.push(Date.now()-t);stalls=0;failures.delete(a.parent_cid)}
        else if (!s.actions.some(x=>x.parent_cid===a.parent_cid)&&s.rows.some(c=>c.cid===a.parent_cid)) {stalls=0}
        else {failures.set(a.parent_cid,(failures.get(a.parent_cid)||0)+1);stalls++}
        if (!s.actions.some(x=>x.parent_cid===a.parent_cid)&&s.rows.some(c=>c.cid===a.parent_cid))done.add(a.parent_cid);
        if (stalls>=3){reason='no-new';break}
      } else if(s.rows.length<=before && j.items.size===n) empty++;
      await sleep(Math.max(0,1100-(Date.now()-t)));
    }
    if (s.partial&&!s.gate) s=await read();
    j.save(s,true);
    j.status(reason,{visible_bottom:!!s.bottom,main_stalls:empty,reply_stalls:stalls,
      unmatched_controls:[...j.pending].map(([parent_cid,text])=>({parent_cid,text}))});
  } catch(e) { j.status('tool-error',{error:e.name}); throw e; }
}

module.exports={Journal,inspect,run};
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

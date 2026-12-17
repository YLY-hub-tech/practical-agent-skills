'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {collect,decode,requestURL,baselineMap}=require('../scripts/douyin_comment_api.cjs');
const id='1000000000000000000', pid='2000000000000000001', sub='2000000000000000002';
const req={parent:null,from:0,size:50,phase:'list'};
const row=(cid,rest={})=>({cid,aweme_id:id,text:'test',reply_comment_total:0,...rest});
const response=(comments,extra={})=>({status:200,body:JSON.stringify({status_code:0,comments,total:2,has_more:0,cursor:50,...extra})});
const read=(dir,f)=>JSON.parse(fs.readFileSync(path.join(dir,f+'.json'),'utf8'));
function folder(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dy-api-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('V1 list and V2 replies use different item keys and preserve ID precision',()=>{
  const one=new URL(requestURL(id,null,10,40)),two=new URL(requestURL(id,pid,20,50));
  assert.equal(one.pathname,'/aweme/v1/web/comment/list/');
  assert.equal(one.searchParams.get('aweme_id'),id);
  assert.equal(two.pathname,'/aweme/v2/web/comment/list/reply/');
  assert.equal(two.searchParams.get('item_id'),id);assert.equal(two.searchParams.get('comment_id'),pid);
  assert.throws(()=>requestURL(id,pid,0,100));
  assert.throws(()=>requestURL('bad',null,0,20));
});
test('empty, rate limited, blocked, malformed or non-progressing responses never signal end',()=>{
  for(const r of [{status:200,body:''},{status:429},{status:403},{status:200,body:'<html>'},
    response([],{status_code:2}),response([],{has_more:null}),response([],{has_more:1,cursor:0}),
    response([],{has_more:1,cursor:100}),response(undefined),response([row(12)]),
    response([row(pid,{aweme_id:sub})])])assert.throws(()=>decode(id,req,r));
  assert.throws(()=>decode(id,{...req,parent:pid},response([row(sub,{reply_id:sub})])));
  assert.equal(decode(id,req,response(null,{total:0})).count,0);
});
test('preview, repeated pages and fresh children count once and never collapse identical text',async t=>{
  const dir=folder(t),body='[note](https://example.invalid/)<z>';
  const queue=[response([row(pid,{reply_comment_total:2,reply_comment:[row(sub,{reply_id:pid,text:body})]})],{has_more:1,total:4}),
    response([row(pid)],{cursor:100,total:4}),
    response([row(sub,{reply_id:pid,text:body}),row('2000000000000000003',{reply_id:pid,text:body})])];
  const result=await collect({dir,id},async()=>queue.shift());
  assert.deepEqual([result.top,result.replies,result.duplicate_rows,result.ended,result.merged_difference],[1,2,2,1,1]);
  assert.equal(result.platform_complete,null);
  assert.equal(read(dir,'reply_audit')[0].difference,0);
  assert.equal(read(dir,'archive').comments.length,3);
  assert.ok(!fs.readFileSync(path.join(dir,'评论全文.md'),'utf8').includes('<z>'));
});
test('history and the live run have separate counts; old-only parent remains linked',async t=>{
  const dir=folder(t),baseline={video_id:id,comments:[{cid:pid,parent_cid:null,reply_count:1,text:'old'}]};
  const queue=[response([]),response([row(sub,{reply_id:pid})],{total:1}),response([])];
  const s=await collect({dir,id,baseline},async()=>queue.shift());
  assert.deepEqual([s.unique,s.baseline,s.merged,s.new_top,s.new_replies],[1,1,2,0,1]);
  assert.equal(read(dir,'new_comments')[0].parent_cid,pid);
  assert.equal(read(dir,'archive').comments[0].text,'old');
  assert.throws(()=>baselineMap(sub,baseline));
  assert.throws(()=>baselineMap(id,{video_id:id,comments:[{cid:sub,parent_cid:pid}]}));
  assert.throws(()=>baselineMap(id,{video_id:id,comments:[...baseline.comments,...baseline.comments]}));
});
test('abort keeps the prior valid page; resume requests just the failed position',async t=>{
  const dir=folder(t),queue=[response([row(pid)],{has_more:1}),{status:200,body:''}];
  await assert.rejects(collect({dir,id},async()=>queue.shift()),/empty-body/);
  assert.equal(read(dir,'capture_summary').state,'partial');
  await assert.rejects(collect({dir,id,resume:true,size:10},null),/different-run/);
  let calls=0;
  const s=await collect({dir,id,resume:true},async url=>{
    calls++;assert.equal(new URL(url).searchParams.get('cursor'),'50');
    return response([row(sub)],{cursor:100});
  });
  assert.equal(calls,1);assert.equal(s.unique,2);
  await collect({dir,id,resume:true},async()=>assert.fail('complete journal must be offline'));
  await assert.rejects(collect({dir,id},null),/nonempty-directory/);
});
test('STOP, invalid journals and a parent conflict fail closed',async t=>{
  const dir=folder(t);
  await assert.rejects(collect({dir,id},async()=>{fs.writeFileSync(path.join(dir,'STOP'),'');return response([row(pid)],{has_more:1});}),/user-stop/);
  const page=read(dir,'pages/000001');page.video_id=sub;
  fs.writeFileSync(path.join(dir,'pages/000001.json'),JSON.stringify(page));
  await assert.rejects(collect({dir,id,resume:true},null),/journal/);
  const queue=[response([row(pid,{reply_comment_total:1}),row(sub)]),response([row(sub,{reply_id:pid})])];
  await assert.rejects(collect({id,dir:folder(t)},async()=>queue.shift()),/parent-conflict/);
});
test('both lists preserve primary pagination and deduplicate the boundary check',async t=>{
  const dir=folder(t),calls=[];
  const s=await collect({dir,id},async url=>{
    const u=new URL(url),start=Number(u.searchParams.get('cursor')),n=Number(u.searchParams.get('count'));
    const reply=u.searchParams.has('comment_id');calls.push([reply,start,n]);
    const child=reply?{reply_id:pid}:{};
    const fresh=String(3000000000000000000n+BigInt(start)+(reply?10000n:0n));
    const c=start===0&&!reply?row(pid,{reply_comment_total:600}):row(fresh,child);
    return response([c],{cursor:start+n,has_more:start<500?1:0,total:600});
  });
  for (const key of [true,false]) {
    assert.deepEqual(calls.filter(x=>x[0]===key).slice(-3),[[key,500,50],[key,450,49],[key,499,50]]);
  }
  assert.equal(s.top,12);assert.equal(s.replies,12);assert.equal(s.duplicate_rows,2);
  assert.equal(s.pages,26);
});
test('media-only rows and changing headline totals remain visible',async t=>{
  const dir=folder(t),queue=[response([row(pid,{text:'',image_list:[{}]})],{has_more:1,total:1}),response([row(sub)],{cursor:100,total:3})];
  const r=await collect({dir,id},async()=>queue.shift());
  assert.deepEqual(r.totals,[1,3]);assert.equal(read(dir,'comments_top')[0].media,'image_only');
});

test('a duplicate-heavy prefix is sampled separately, including the first page at 500 and new parents',async t=>{
  const dir=folder(t),calls=[];
  const s=await collect({dir,id,size:45},async url=>{
    const u=new URL(url),a=Number(u.searchParams.get('cursor')),n=Number(u.searchParams.get('count'));
    if(u.searchParams.has('comment_id'))return response([row(sub,{reply_id:pid})],{total:1});
    calls.push([a,n]);
    const key=String(4000000000000000000n+BigInt(a));
    const rows=[row(key)];
    if (a===45)rows.push(row('4000000000000000000'));
    if (a===500)rows.push(row(pid,{reply_comment_total:1}));
    return response(rows,{cursor:a+n,has_more:a<540?1:0,total:720});
  });
  assert.ok(calls.some(([a,n])=>a===500&&n===50));
  assert.ok(!calls.some(([a,n])=>a>500&&n===20));
  assert.equal(s.ended,1);assert.equal(s.new_replies,1);
  const replay=await collect({id,dir,size:45,resume:true},async()=>assert.fail('must reuse immutable pages'));
  assert.equal(replay.unique,s.unique);
});

test('a live reply locates its historical parent without inflating the net count',async t=>{
  const dir=folder(t),baseline={video_id:id,comments:[{cid:pid,parent_cid:null,reply_count:1},{cid:sub,parent_cid:pid}]};
  const queue=[response([]),response([row(sub,{reply_id:pid})],{total:1})];
  const s=await collect({dir,id,baseline},async url=>{
    if(queue.length)return queue.shift();
    assert.equal(new URL(url).searchParams.get('insert_ids'),pid);
    return response([row(pid,{reply_comment_total:1})]);
  });
  assert.deepEqual([s.top,s.replies,s.new_top,s.new_replies,s.matched_lookups],[1,1,0,0,1]);
});
test('only verified links yield new rows; unresolved IDs are never counted or guessed',async t=>{
  const dir=folder(t),to='3000000000000000080',miss='3000000000000000081';
  const queue=[response([row(pid,{reply_comment_total:4})],{total:5}),response([
    row(sub,{reply_id:pid,reply_to_reply_id:to}),row('3000000000000000010',{reply_id:pid,reply_to_reply_id:to}),
    row('3000000000000000011',{reply_id:pid,reply_to_reply_id:miss})],{total:4})];
  const calls=[];
  const s=await collect({dir,id},async url=>{
    if(queue.length)return queue.shift();
    const target=new URL(url).searchParams.get('insert_ids');
    calls.push(target);
    return response([row(pid,{reply_comment_total:4,reply_comment:target===to?[row(to,{reply_id:pid})]:[]})],{total:5});
  });
  assert.deepEqual(calls,[to,miss]);assert.equal(s.replies,4);
  assert.equal(s.matched_lookups,1);assert.equal(s.lookups,2);
  assert.equal(read(dir,'archive').comments.some(c=>c.cid===miss),false);
  const again=await collect({id,dir,resume:true},async()=>assert.fail('must read journal'));
  assert.equal(again.unique,s.unique);
});
test('foreign parent cannot satisfy a linked reply lookup',()=>{
  const target='3000000000000000077';
  const p=response([row(sub,{reply_comment:[row(target,{reply_id:sub})]})]);
  assert.throws(()=>decode(id,{...req,target,targetParent:pid},p),/wrong-target-parent/);
});

test('dual separates cursors, shares thread jobs and counts distinct new top IDs',async t=>{
  const dir=folder(t),calls=[];
  const baseline={video_id:id,comments:[{cid:pid,parent_cid:null,reply_count:0}]};
  const third='3000000000000000088',child='3000000000000000089';
  const q=[response([row(pid),row(sub)]),response([row(sub)],{cursor:7,has_more:1}),
    response([row(third,{reply_comment_total:1})]),response([row(child,{reply_id:third})],{total:1})];
  const o={id,dir,local:true,dual:true,baseline};
  const s=await collect(o,async(url,view)=>{
    const a=new URL(url).searchParams;
    calls.push([view,a.get('cursor'),a.get('comment_id')]);
    return q.shift();
  });
  assert.deepEqual(calls,[['profile','0',null],['guest','0',null],['guest','7',null],['profile','0',third]]);
  assert.deepEqual([s.top,s.new_top,s.new_replies,s.top_views.shared,s.top_views.union],[3,2,1,1,3]);
  assert.equal(s.top_views.profile.new_only,0);
  assert.equal(s.top_views.guest.new_only,1);
  assert.equal(s.top_end,true);
  assert.deepEqual((await collect({...o,resume:true},()=>assert.fail())).top_views,s.top_views);
});
test('dual refuses implicit profile access, preserves partial data and resumes in the right session',async t=>{
  const dir=folder(t);
  const o={id,dir,dual:true,local:true};
  await assert.rejects(collect({...o,local:false},null),/dual-requires/);
  const q=[response([row(pid)]),{status:429}];
  await assert.rejects(collect(o,async()=>q.shift()),/rate-limited/);
  assert.equal(read(dir,'progress').top_end,false);
  assert.equal(read(dir,'archive').comments.length,1);
  await assert.rejects(collect({...o,dual:false,resume:true},null),/different-run/);
  const s=await collect({...o,resume:true},async(url,view)=>{
    assert.equal(view,'guest');return response([row(pid)]);
  });
  assert.equal(s.top_views.shared,1);
});
test('incremental replies reuse matched counts only when both views agree',async t=>{
  const dir=folder(t);
  const baseline={video_id:id,comments:[{cid:pid,parent_cid:null,reply_count:1},{cid:sub,parent_cid:pid}]};
  const o={dir,id,baseline,local:true,dual:true,gapsOnly:true};
  await assert.rejects(collect({...o,baseline:null},null),/gaps-requires/);
  const one=response([row(pid,{reply_comment_total:1})]);
  const q=[one,one];
  const s=await collect(o,async()=>q.shift());
  assert.deepEqual([s.reused_threads,s.ended,s.new_replies,s.merged],[1,0,0,2]);
  assert.equal(read(dir,'reply_audit')[0].reused,true);
  await assert.rejects(collect({...o,gapsOnly:false,resume:true},null),/different-run/);
  const seq=[one,response([row(pid,{reply_comment_total:2})]),response([row(sub,{reply_id:pid}),
    row('3000000000000000080',{reply_id:pid})])];
  const x=await collect({...o,dir:folder(t)},async()=>seq.shift());
  assert.deepEqual([x.reused_threads,x.ended,x.new_replies],[0,1,1]);
});

function clock(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,0,1)});
  return async ms=>t.mock.timers.tick(ms);
}
const history={video_id:id,comments:[{cid:pid,parent_cid:null,text:'prior',reply_count:0}]};
const plan={id,baseline:history,rounds:2,intervalSeconds:30,samplePages:1};
test('windows measure shared-ID order, not shifts from insertions or repeats',()=>{
  const {compareOrder}=require('../scripts/douyin_comment_api.cjs');
  assert.deepEqual(compareOrder(['a','b','b'],['x','a','b']),{common:2,entered:1,left:0,moved_common:0,identical:false});
  assert.deepEqual(compareOrder(['a','b','c'],['c','b']),{common:2,entered:0,left:1,moved_common:2,identical:false});
});
test('bounded dual windows preserve history and count newly returned IDs once across both routes',async t=>{
  const dir=folder(t),tick=clock(t),calls=[],extra='3000000000000000050',child='3000000000000000051';
  const page=rows=>response(rows,{has_more:1,total:100});
  const queue=[page([row(pid),row(sub)]),page([row(pid)]),
    page([row(sub),row(pid)]),page([row(extra,{reply_comment_total:1}),row(sub)]),
    response([row(child,{reply_id:extra})],{total:1})];
  const s=await collect({...plan,dir,dual:true,local:true},async(url,view)=>{
    calls.push([view,Date.now()]);return queue.shift();
  },tick);
  assert.deepEqual(calls.map(x=>x[0]),['profile','guest','profile','guest','profile']);
  assert.equal(calls[2][1]-calls[1][1],30000);
  assert.deepEqual([s.windows_completed,s.top_end,s.new_top,s.new_replies,s.merged],[2,false,2,1,4]);
  const w=read(dir,'time_series').windows;
  assert.deepEqual(w.map(r=>r.new_top),[1,1]);
  assert.equal(w[1].views.profile.vs_previous.moved_common,2);
  assert.equal(w[1].views.guest.pages[0].vs_previous.entered,2);
  assert.equal(s.top_views.shared,2);
  assert.equal(s.top_views.guest.main_pages,2);
  assert.equal(s.top_views.guest.ended,false);
});
test('windows resume after a blocked page, reject option drift and replay without network or delays',async t=>{
  const dir=folder(t),tick=clock(t),o={...plan,dir,dual:true,local:true};
  const q=[response([row(pid)]),response([row(pid)]),response([row(pid)]),{status:429}];
  await assert.rejects(collect(o,async()=>q.shift(),tick),/rate-limited/);
  assert.equal(read(dir,'capture_summary').windows_completed,1);
  await assert.rejects(collect({...o,resume:true,intervalSeconds:31},null,tick),/different-run/);
  const replay={...o,resume:true};
  await tick(24*60*60*1000);
  let calls=0;
  const r=await collect(replay,async(u,v)=>{calls++;assert.equal(v,'guest');return response([row(sub)]);},()=>assert.fail());
  assert.equal(calls,1);assert.equal(r.top_end,true);assert.equal(r.new_top,1);
  const later=read(dir,'time_series').windows[1];
  assert.equal(later.interrupted,true);
  assert.deepEqual(later.resume_pages,[4]);
  assert.equal(later.span_ms,86400000);
  assert.equal(later.views.guest.vs_previous,null);
  assert.equal(later.views.guest.time_increases,null);
  assert.equal((await collect(replay,()=>assert.fail(),()=>assert.fail())).merged,2);
  assert.deepEqual(read(dir,'time_series').windows[1],later);
});
test('STOP works during the interval and resume waits only the remainder',async t=>{
  const dir=folder(t),tick=clock(t),o={...plan,dir},stop=path.join(dir,'STOP');
  let calls=0;
  const readOne=async()=>{calls++;return response([row(pid)]);};
  await assert.rejects(collect(o,readOne,async ms=>{await tick(ms);fs.writeFileSync(stop,'');}),/user-stop/);
  assert.equal(calls,1);
  const start=Date.now();
  fs.unlinkSync(stop);
  await collect({...o,resume:true},readOne,tick);
  assert.equal(Date.now()-start,29000);
  assert.equal(calls,2);
});
test('invalid or unbounded schedules never open a session',async t=>{
  for(const x of [{baseline:null},{rounds:1},{rounds:9},{intervalSeconds:0},{samplePages:0},{samplePages:101},{rounds:undefined}]){
    await assert.rejects(collect({...plan,dir:folder(t),...x},()=>assert.fail()),/windows-require-baseline|invalid-window-plan/);
  }
});
test('different cursors are not compared; reply counts changed later trigger V2 only for observed parents',async t=>{
  const dir=folder(t),tick=clock(t),other='3000000000000000011';
  const o={...plan,dir,samplePages:2,baseline:{video_id:id,comments:[...history.comments,{cid:other,parent_cid:null,reply_count:2}]}};
  const q=[response([row(pid)],{has_more:1,cursor:7}),response([row(pid)]),
    response([row(pid,{reply_comment_total:1})],{has_more:1,cursor:9}),response([row(pid,{reply_comment_total:1})]),
    response([row(sub,{reply_id:pid})],{total:1})];
  const s=await collect(o,async()=>q.shift(),tick);
  const w=read(dir,'time_series').windows;
  assert.equal(w[1].views.guest.pages[1].vs_previous,null);
  assert.equal(w[0].views.guest.duplicates,1);
  assert.equal(s.threads,1);assert.equal(s.ended,1);assert.equal(s.new_replies,1);
  assert.equal(read(dir,'archive').comments[0].reply_count,1);
});
test('missing current reply totals keep history; a real zero overrides it',async t=>{
  const baseline={video_id:id,comments:[{cid:pid,parent_cid:null,reply_count:1}]};
  const tick=clock(t);
  for(const n of [undefined,0]){
    const dir=folder(t);
    const a=response([row(pid,{reply_comment_total:n})]);
    const q=[a,a,response([row(sub,{reply_id:pid})],{total:1})];
    await collect({...plan,dir,baseline},async()=>q.shift(),tick);
    assert.equal(read(dir,'archive').comments[0].reply_count,n??1);
  }
});
test('a timed network interruption retries the same cursor once without duplicating rows or retrying access errors',async t=>{
  const tick=clock(t),dir=folder(t),calls=[];
  const s=await collect({...plan,dir},async(url,view)=>{
    calls.push([url,view,Date.now()]);
    if(calls.length===1) throw Object.assign(Error(),{reason:'fetch-failed'});
    return response([row(pid)]);
  },tick);
  assert.equal(calls.length,3);
  assert.equal(calls[1][2]-calls[0][2],10000);
  assert.deepEqual(calls[0].slice(0,2),calls[1].slice(0,2));
  assert.equal(read(dir,'pages/000001').after_retry,true);
  assert.equal(s.pages,2);
  for(const reason of ['http-403','rate-limited','fetch-failed']){
    let n=0;
    await assert.rejects(collect({...plan,dir:folder(t)},async()=>{n++;throw Object.assign(Error(reason),{reason});},tick),new RegExp(reason));
    assert.equal(n,reason==='fetch-failed'?2:1);
  }
});

const {guestListInPage,guestResult}=require('../scripts/douyin_comment_api.cjs');
test('guest XHR starts relative to the one video and checks the returned route',async()=>{
  const vm=require('node:vm'),url=requestURL(id,null,50,50);
  const target='https://www.douyin.com/video/'+id;
  const call=async(resultURL)=>{
    class XHR {
      open(method,relative){assert.equal(method,'GET');assert.equal(new URL(relative,target).href,url);}
      send(){this.responseURL=resultURL;this.status=200;this.responseText='{}';this.onload();}
    }
    return vm.runInNewContext('('+guestListInPage.toString()+')({url,target})',
      {url,target,URL,location:new URL(target),XMLHttpRequest:XHR});
  };
  assert.equal(guestResult(await call(url)).route,'main');
  assert.equal(guestResult(await call(url.replace('www.','www-hj.'))).route,'alternate');
  for (const bad of ['https://else.invalid/',url.replace(id,pid),url+'&cursor=10',url.replace('www.','www-hj.evil.'),url.replace('https:','http:')]) {
    const r=await call(bad);
    assert.throws(()=>guestResult(r),/wrong-response/);
  }
});
test('only an empty guest alternate permits a reload of this same page; replay needs no network',async t=>{
  const dir=folder(t),tick=clock(t),seen=[];
  const o={...plan,dir,dual:true,local:true};
  const s=await collect(o,async(url,view,action)=>{
    seen.push([url,view,!!action?.reloadGuest]);
    if(seen.length===2)return guestResult({status:200,route:'alternate',body:' '});
    return {...response([row(view==='profile'?pid:sub)]),route:'main'};
  },tick);
  assert.deepEqual(seen.map(x=>x.slice(1)),[['profile',false],['guest',false],['guest',true],['profile',false],['guest',false]]);
  assert.equal(seen[1][0],seen[2][0]);
  assert.equal(s.pages,4);assert.equal(s.unique,2);assert.equal(s.new_top,1);
  assert.equal(read(dir,'pages/000002').guest_reloaded,true);
  assert.equal((await collect({...o,resume:true},()=>assert.fail(),()=>assert.fail())).unique,2);
});
test('no fallback for access errors, invalid JSON or mismatch, empty main, or repeated empty alternate',async t=>{
  const tick=clock(t);
  for(const [status,route,body,reason] of [[429,'alternate','','rate-limited'],[403,'alternate','','http-failure'],
    [200,'main','','empty-body'],[200,'alternate','<html>','non-json'],[200,'alternate','{"status_code":8}','business-status'],
    [200,'alternate','','guest-alternate-empty']]){
    let n=0;const dir=folder(t);
    await assert.rejects(collect({...plan,dir},async()=>{n++;return guestResult({status,route,body});},tick),new RegExp(reason));
    assert.equal(n,reason==='guest-alternate-empty'?2:1);
    assert.equal(read(dir,'progress').state,'partial');assert.equal(read(dir,'progress').pages,0);
  }
});
test('redirect has a final status, but denial and rate-limit are sticky',()=>{
  const {responseStatus}=require('../scripts/douyin_comment_api.cjs');
  assert.equal([302,200].reduce(responseStatus,null),200);
  assert.equal([302,403,200].reduce(responseStatus,null),403);
  assert.equal([200,429,200].reduce(responseStatus,null),429);
});
test('verification in a same-URL dialog stops guest recovery',async()=>{
  const {verificationVisible,checkPage}=require('../scripts/douyin_comment_api.cjs');
  const vm=require('node:vm'),target='https://www.douyin.com/video/'+id;
  const frame={tagName:'IFRAME',getClientRects:()=>[{}]};
  const run=(fn,nodes)=>vm.runInNewContext('('+fn.toString()+')()',
    {document:{querySelectorAll:()=>nodes},getComputedStyle:()=>({opacity:'1'})});
  const page={url:()=>target,evaluate:fn=>run(fn,[frame])};
  await assert.rejects(checkPage(page,target),/verification-required/);
  await assert.rejects(checkPage({...page,url:()=>target+'1'},target),/wrong-page/);
  assert.equal(run(verificationVisible,[]),false);
});
test('a guest navigation permits one guarded retry but never a different video or challenge',async t=>{
  const tick=clock(t),dir=folder(t);let calls=0;
  await assert.rejects(collect({...plan,dir},async(url,view,opt)=>{
    calls++;
    if(calls===1) throw Object.assign(Error(),{reason:'page-navigated'});
    assert.equal(opt.settleGuest,true);assert.equal(opt.reloadGuest,false);
    throw Object.assign(Error('verification-required'),{reason:'verification-required'});
  },tick),/verification-required/);
  assert.equal(calls,2);assert.equal(read(dir,'progress').pages,0);
});
test('a confirmed guest navigation supersedes partial headers or abort, never HTTP denial',()=>{
  const {transferFailure}=require('../scripts/douyin_comment_api.cjs');
  const msg='page.evaluate: Execution context was destroyed, most likely because of a navigation';
  for(const status of [null,200])assert.equal(transferFailure(status,'net::ERR_ABORTED',msg,true),'page-navigated');
  assert.equal(transferFailure(200,null,'read failed',true),'incomplete-response');
  assert.equal(transferFailure(200,null,msg,false),'incomplete-response');
  assert.equal(transferFailure(403,null,msg,true),'http-403');
  assert.equal(transferFailure(429,null,msg,true),'rate-limited');
});
test('XHR only retries a confirmed transient reset without HTTP response, including ordinary dual mode',async t=>{
  const raw={problem:'guest-network',status:0};
  const reset='net::ERR_CONNECTION_RESET';
  assert.throws(()=>guestResult(raw,200,reset),/guest-network/);
  assert.throws(()=>guestResult(raw,403,reset),/http-failure/);
  assert.throws(()=>guestResult(raw,429,reset),/rate-limited/);
  assert.throws(()=>guestResult(raw,null,'net::ERR_ABORTED'),/guest-network/);
  const tick=clock(t),dir=folder(t);let badURL,repeat=0;
  await assert.rejects(collect({dir,id,local:true,dual:true},async(url,view)=>{
    if(view==='profile')return response([row(pid)]);
    if(!badURL){badURL=url;return guestResult(raw,null,reset);}
    assert.equal(url,badURL);repeat++;
    return guestResult(raw,429,reset);
  },tick),/rate-limited/);
  assert.equal(repeat,1);
});
test('journal replacement tolerates brief Windows locks without repeating a request or deleting files',()=>{
  const {replaceJournal}=require('../scripts/douyin_comment_api.cjs');
  let calls=0;
  const locked=()=>{throw Object.assign(Error(),{code:'EPERM'});};
  replaceJournal('next','current',(tmp,dst)=>{
    assert.equal(tmp,'next');assert.equal(dst,'current');
    if(!calls++)locked();
  },'win32');
  assert.equal(calls,2);
  assert.throws(()=>replaceJournal('a','b',locked,'linux'),/journal-replace-failed/);
  assert.throws(()=>replaceJournal('a','b',()=>{throw Error();},'win32'),/journal-replace-failed/);
});

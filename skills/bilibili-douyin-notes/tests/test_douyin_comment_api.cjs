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

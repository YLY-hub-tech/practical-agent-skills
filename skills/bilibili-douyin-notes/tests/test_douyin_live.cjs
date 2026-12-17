// Synthetic fixtures only. Run with node --test tests/test_douyin_live.cjs.
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Journal,run}=require('../scripts/douyin_live.cjs');
function dir(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'douyin-local-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
function sample(n=1,open=true) {
  const replies=Array.from({length:n},(_,i)=>({cid:'r'+i,text:'demo'}));
  return {rows:[{cid:'1',text:'a',replies},{cid:'2',text:'b',replies:[]}],
    actions:open?[{parent_cid:'1',text:'展开更多'}]:[],skipped:[],counter:'20'};
}
test('write once, resume and clear resolved controls',t=>{
  const p=dir(t),j=new Journal(p,'123');
  j.save(sample());j.save(sample());
  assert.equal(j.seq,1);
  fs.writeFileSync(path.join(p,'raw','dom_000002.json.tmp'),'partial');
  const k=new Journal(p,'123');
  assert.equal(k.pending.size,1);
  k.save(sample(4,false));
  assert.equal(k.items.size,6);assert.equal(k.pending.size,0);
  assert.equal(k.items.get('r0'),'1');
  const b=JSON.parse(fs.readFileSync(path.join(p,'raw','dom_000002.json')));
  assert.equal(b.comments.length,1);assert.equal(b.comments[0].replies.length,3);
  assert.throws(()=>new Journal(p,'456'),/Mismatched/);
});
test('count-only changes and missed parents remain visible',t=>{
  const p=dir(t),j=new Journal(p,'123');
  j.save(sample());
  j.save({...sample(),counter:'19',rows:[sample().rows[1]],actions:[]});
  assert.equal(j.pending.size,1);
  assert.deepEqual(j.counts.map(x=>x.value),['20','19']);
});
test('cannot silently move reply to another parent',t=>{
  const j=new Journal(dir(t),'123'),a=sample(0,false);
  a.rows[0].replies=[{cid:'dup',text:'a'}];
  a.rows[1].replies=[{cid:'dup',text:'b'}];
  assert.throws(()=>j.save(a),/Conflicting/);
});
test('large thread writes only new replies',t=>{
  const j=new Journal(dir(t),'123');
  for(let i=0;i<100;i++)j.save(sample(i*10+10,i<99));
  assert.equal(j.seq,100);assert.equal(j.items.size,1002);
  const size=fs.readdirSync(j.raw).reduce((n,f)=>n+JSON.parse(fs.readFileSync(path.join(j.raw,f))).comments.reduce((s,c)=>s+c.replies.length,0),0);
  assert.equal(size,1000);
});
test('list bottom and replies are different stopping conditions',async t=>{
  const target=dir(t);
  let clicks=0,scrolls=0;
  const end={scrollIntoViewIfNeeded:async()=>{},boundingBox:async()=>({x:0,y:0})};
  const more={evaluate:async()=>true,click:async()=>{clicks++}};
  const root={locator:()=>({nth:()=>more,last:()=>end})};
  const page={goto:async()=>{},locator:()=>root,
    mouse:{move:async()=>{},wheel:async()=>{scrolls++}},
    evaluate:async()=>({...sample(clicks*3,clicks===0),bottom:scrolls>0})};
  await run(page,'123',target);
  const progress=JSON.parse(fs.readFileSync(path.join(target,'capture','progress.json')));
  assert.equal(progress.reason,'bottom');
  assert.equal(progress.unique,5);
  assert.equal(progress.pending,0);
  assert.equal(clicks,1);
});

'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),test=require('node:test');
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8').split('<script>')[1].split('</script>')[0].split("load();$('archiveSearch')")[0];
function fixture(overrides={}){
 const fields=new Map(),warnings=[];
 const record={id:'sample',sourceJobId:'posting',company:'Synthetic Company',role:'AE',status:'Applied',dateApplied:'2024-02-25',...overrides};
 const workspace={jobs:[{...record,id:'posting',sourceJobId:undefined,preparationRequestedAt:'2024-02-22'}],history:[record]};
 const c=vm.createContext({workspace,URL,structuredClone,alert:m=>warnings.push(m),setInterval(){},setTimeout(){},clearTimeout(){},
  document:{getElementById(id){if(!fields.has(id))fields.set(id,{addEventListener(){}});return fields.get(id)},addEventListener(){}},window:{addEventListener(){}}});
 const run=s=>vm.runInContext(s,c);
 run(source+'\ndata=workspace;draw=()=>reconcileApplications(data);closeModal=()=>{};');
 const h=()=>run('data.history[0]'),tasks=()=>c.lifeTasks(h());
 const change=delta=>{const current=h(),next={...structuredClone(current),...delta};assert.equal(c.lifeHistoryChange(current,next,false),true);assert.ok(c.lifecycleSave(current,next));};
 return {c,run,h,tasks,change,warnings};
}
const clone=structuredClone;
test('Day 7 and 14 span leap day, invalid sends and replayed clicks cannot create duplicates',()=>{
 const {c,h,tasks}=fixture(),initial=h(),t=tasks()[0];
 assert.equal(t.due,'2024-03-03');
 assert.equal(c.lifeAction(initial,t.id,'2024-02-24'),false);
 assert.equal(c.lifeAction(initial,t.id,'2024-02-30'),false);
 assert.equal(c.lifeAction(initial,t.id,'2024-03-03'),true);
 assert.equal(c.lifeAction(initial,t.id,'2024-03-03'),false);
 assert.equal(tasks().length,1);assert.equal(tasks()[0].due,'2024-03-10');
 assert.equal(c.lifeAction(h(),tasks()[0].id,'2024-03-09'),false);
 assert.equal(c.lifeAction(h(),tasks()[0].id,'2024-03-10'),true);
 assert.equal(tasks().length,0);assert.equal(h().followUp,'');
 assert.equal(h().lifecycleLog.filter(x=>x.finished).length,2);
 assert.match(c.lifeTimeline(h()),/Sent 10 Mar 2024/);
});
test('Old reminders honour explicit dates, prior sends, missing evidence and closure',()=>{
 assert.equal(fixture({followUp:'2024-03-05'}).tasks()[0].due,'2024-03-05');
 assert.equal(fixture({lastFollowUpAt:'2024-03-06T22:00:00Z',followUpCount:1,followUp:'2024-03-09'}).tasks()[0].due,'2024-03-13');
 for(const previous of [{followUpCount:1},{followUpCount:2},{nextAction:'Do not chase'},{lastResponseAt:'2024-03-01'},{responseSummary:'Reply received'},{status:'On hold'},{status:'Offer'},{status:'Interview scheduled'}]){
  const {h,tasks}=fixture(previous);const before=JSON.stringify(h());assert.equal(tasks().length,0);assert.equal(JSON.stringify(h()),before);
 }
});
test('Dismiss first closes the sequence even after a note, sync and reload',()=>{
 const {c,run,h,tasks,change}=fixture(),first=tasks()[0];
 assert.ok(c.lifeAction(h(),first.id,null));change({notes:'Retained.'});
 run('data=JSON.parse(JSON.stringify(mergedWorkspace(data,data)))');
 assert.equal(tasks().length,0);assert.equal(h().followUp,'');
 assert.equal(h().lifecycleLog.filter(x=>x.type==='Dismissed').length,1);
});
test('Overlapping records for one posting give only one pending action',()=>{
 const {c,run}=fixture();
 run("data.history.push({...data.history[0],id:'other'});");
 const visible=c.followUpItems();
 assert.equal(visible.length,1);
 const primary=run('data.history').find(x=>x.id===visible[0].id);
 assert.ok(c.lifeAction(primary,visible[0].task.id,null));
 assert.equal(c.followUpItems().length,0,'an older duplicate cannot restore a dismissed sequence');
});
test('Response or recruitment progression closes the routine schedule and inactivates the plan',()=>{
 for(const update of [{status:'Interview scheduled',interviewDate:'2024-03-12',interviewTime:'09:30'},{status:'Withdrawn'},{status:'Rejected'},{status:'Offer'},{lastResponseAt:'2024-03-02'},{responseSummary:'Interview invitation'}]){
  const {tasks,h,change,run}=fixture({followUp:'2024-03-03',followUpPlan:{forDue:'2024-03-03',forStatus:'Applied',ready:true,body:'Original draft'}});
  change(update);
  assert.equal(tasks().length,0);assert.equal(h().followUp,'');assert.equal(run('data.jobs[0].followUp'),'');
  assert.equal(h().followUpPlan.ready,false);assert.equal(h().followUpPlan.body,'Original draft');
  assert.ok(h().lifecycleLog.some(x=>x.type==='Reminders cancelled'));
 }
});
test('New invitation cancels both old interview tasks and keeps the stage-specific preparation',()=>{
 const {c,h,tasks,change,run}=fixture();
 change({status:'Interview scheduled',interviewDate:'2024-03-12',interviewTime:'09:30',interviewStage:'First interview'});
 const id=h().currentInterviewId;assert.equal(h().interviews[0].preparationStatus,'requested');
 const prep='INTERVIEW PREPARATION | 2024-03-12 09:30 | First interview\n'+'Practice content. '.repeat(60);
 h().interviewPrep=prep;
 const stage={...c.interviewStages(h())[0],completedAt:'2024-03-12T10:05:00.000Z',status:'Interview completed',discussion:'a complex sales process',feedback:'Private comments'};
 const completed={...h(),status:'Interview completed',interviews:[stage]};
 c.startInterviewTasks(completed,stage);c.lifecycleSave(h(),completed);
 assert.equal(tasks().length,2);assert.equal(tasks().find(t=>t.kind==='decision').due,'2024-03-19');
 const next={...h(),status:'Final interview',interviewStage:'Final interview',interviewDate:'2024-03-19',interviewTime:'14:30',interviewPrep:''};
 assert.ok(c.lifeHistoryChange(h(),next,true));c.lifecycleSave(h(),next);
 assert.equal(tasks().length,0);assert.equal(h().interviews.length,2);
 assert.equal(h().interviews[0].id,id);assert.equal(h().interviews[0].interviewPrep,prep);
 assert.equal(h().interviews[0].feedback,'Private comments');
 assert.equal(run('interviewItems().filter(x=>!x.isPast).length'),1);
 assert.equal(c.savedInterviewPrep(c.interviewItems().find(s=>s.stageId===id)),prep);
 assert.equal(c.savedInterviewPrep(c.interviewItems().find(s=>s.stageId!==id)),'');
});
test('UK elapsed hour deadlines and calendar days remain distinct at autumn clock change',()=>{
 const {c,h}=fixture({status:'Interview completed',currentInterviewId:'stage'});
 const stage={id:'stage',interviewDate:'2024-10-26',completedAt:c.ukInstant('2024-10-26','15:00')};
 h().interviews=[stage];c.startInterviewTasks(h(),stage);
 const thanks=c.lifeTasks(h()).find(x=>x.kind==='thanks');
 assert.equal(c.ukParts(thanks.dueAt).time,'14:00');
 assert.equal(c.lifeTasks(h()).find(x=>x.kind==='decision').due,'2024-11-02');
 assert.equal(c.ukInstant('2024-03-31','01:15'),'');
});
test('Two-device readback preserves a pending final across stale copies and closes it after a reply',async()=>{
 let db={content:{history:[],jobs:[]},updated_at:'2024-02-25T00:00:00Z'},n=0;
 function device(){
  const f=fixture();f.c.client={from(){let expected,write;return {select(){return this},eq(k,v){if(k==='updated_at')expected=v;return this},update(v){write=v;return this},
   async maybeSingle(){if(!write)return {data:clone(db)};assert.equal(expected,db.updated_at);n++;db=clone(write);return {data:{updated_at:db.updated_at}}}
  }}};
  f.sync=async()=>{try{assert.equal(await f.run("cloudEnabled=true;cloudClient=client;cloudUser={id:'synthetic'};cloudSynchronize()"),true)}finally{f.run("cloudEnabled=false")}};
  return f;
 }
 const a=device(),b=device();await a.sync();await b.sync();
 assert.ok(a.c.lifeAction(a.h(),a.tasks()[0].id,'2024-03-06'));await a.sync();
 b.change({notes:'Newer note'});await b.sync();await a.sync();
 assert.equal(a.tasks().length,1);assert.equal(a.tasks()[0].due,'2024-03-13');
 assert.equal(a.h().notes,'Newer note');assert.equal(a.h().lastFollowUpAt,'2024-03-06');
 a.change({lastResponseAt:'2024-03-09',responseSummary:'Invitation'});await a.sync();
 b.change({notes:'Further note'});await b.sync();await a.sync();
 assert.equal(a.tasks().length,0);assert.equal(b.tasks().length,0);assert.equal(db.content.history.length,1);
 assert.equal(db.content.history[0].responseSummary,'Invitation');assert.ok(n>1);
});

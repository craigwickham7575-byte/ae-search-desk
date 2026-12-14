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
test('An agreed final chase later than both safety floors survives draft save and merge',()=>{
 const prior={lastFollowUpAt:'2024-03-06',followUpCount:1,followUp:'2024-03-23'};
 const {c,h,tasks,run}=fixture(prior);
 const before=clone(run('data'));
 assert.equal(tasks()[0].due,prior.followUp);
 assert.ok(c.lifeTaskEdit(h(),tasks()[0],{body:'Draft for review',channel:'Email'}));
 const merged=c.mergedWorkspace(before,run('data'));
 assert.equal(merged.history[0].followUp,prior.followUp);
 assert.equal(merged.jobs[0].followUp,prior.followUp);
 assert.equal(c.lifeTasks(merged.history[0])[0].due,prior.followUp);
});
test('A stale vacancy edit cannot restore a chase, or rewind a confirmed booking',()=>{
 const {c,run,h,tasks,change}=fixture({followUp:'2024-03-03'});
 const stale=clone(run('data'));
 for(const item of [stale.jobs[0],stale.history[0]]){item.editedAt='2099-01-01';item.notes='Unrelated newer note';}
 function check(due,status){
  const live=run('data');
  for(const [remote,local] of [[stale,live],[live,stale]]){
   const w=c.mergedWorkspace(clone(remote),clone(local));
   assert.equal(w.history[0].status,status);
   assert.equal(w.jobs[0].status,status);
   assert.equal(w.history[0].followUp,due);
   assert.equal(w.jobs[0].followUp,due);
   assert.equal(w.jobs[0].notes,'Unrelated newer note');
   assert.equal(w.jobs[0].preparationRequestedAt,'2024-02-22');
  }
 }
 assert.ok(c.lifeAction(h(),tasks()[0].id,'2024-03-06'));check('2024-03-13','Applied');
 assert.ok(c.lifeAction(h(),tasks()[0].id,null));check('','Applied');
 change({status:'Interview scheduled',interviewDate:'2024-03-12',interviewTime:'09:30',interviewStage:'First interview'});
 check('','Interview scheduled');
 for(const status of ['Approved for preparation','Awaiting Alex QA','Ready for Application','Rejected','Withdrawn']){
  const w=clone(run('data')),j=w.jobs[0];
  Object.assign(j,{status,followUp:'',packReviewLog:[{decision:'prepared',fileIds:['synthetic-a','synthetic-b']}]});
  const before=clone(j);
  c.syncLifecycleVacancies(w);
  assert.deepEqual(j,before);
 }
});
test('A scheduler write survives a newer unrelated note only for the same live booking',()=>{
 const {c,run,h,change}=fixture({interviewPrep:''});
 change({status:'Interview scheduled',interviewDate:'2024-03-12',interviewTime:'09:30',interviewStage:'First interview'});
 const prepared=clone(run('data'));
 const prep='INTERVIEW PREPARATION | 2024-03-12 09:30 | First interview\n'+'Synthetic preparation. '.repeat(30);
 Object.assign(prepared.history[0],{interviewPrep:prep,editedAt:'2098-12-01'});
 change({notes:'Unrelated note'});h().editedAt='2099-01-01';
 for(const [remote,local] of [[prepared,run('data')],[run('data'),prepared]]){
  const merged=c.mergedWorkspace(clone(remote),clone(local)).history[0];
  assert.equal(merged.interviewPrep,prep);
  assert.equal(c.currentInterview(merged).interviewPrep,prep);
  assert.equal(merged.notes,'Unrelated note');
 }
 change({interviewDate:'2024-03-13'});
 const moved=c.mergedWorkspace(prepared,run('data')).history[0];
 assert.equal(moved.interviewDate,'2024-03-13');assert.equal(moved.interviewPrep,'');
});
test('Follow-up research survives newer notes, and a new assessment invalidates draft approval',()=>{
 const {c,run,h,tasks,change}=fixture({followUp:'2024-03-03'});
 const researched=clone(run('data')),t=tasks()[0];
 const current={forStatus:'Applied',forDue:t.due,channel:'Email',body:'Synthetic draft',ready:true,
   recipient:'Example',recommendation:'Check the thread',preparedAt:'2024-03-01',forTaskId:t.id};
 Object.assign(researched.history[0],{followUpPlan:current,editedAt:'2024-03-01'});
 change({notes:'Unrelated note'});h().editedAt='2099-01-01';
 for(const [remote,local] of [[researched,run('data')],[run('data'),researched]]){
  const merged=c.mergedWorkspace(clone(remote),clone(local)).history[0];
  assert.equal(c.lifeDraftPlan(merged,t).body,current.body);
  assert.equal(merged.notes,'Unrelated note');
 }
 h().followUpPlan={...current,forTaskId:'other-stage'};
 assert.equal(c.lifeDraftPlan(h(),t),null);
 delete h().followUpPlan.forTaskId;
 assert.equal(c.lifeDraftPlan(h(),t).body,current.body);
 h().followUpPlan=current;
 const d={channel:'Email',body:current.body,subject:'Synthetic',approvedAt:'2024-03-01'};
 d.approvalKey=c.draftReviewKey(h(),t,d);
 assert.ok(c.lifeTaskEdit(h(),t,d));
 assert.ok(c.lifeDraftApproved(h(),tasks()[0]));
 h().followUpPlan={...current,ready:false,recommendation:'Reply detected, review the correspondence.'};
 assert.equal(c.lifeDraftApproved(h(),tasks()[0]),false);
 assert.ok(c.lifeAction(h(),tasks()[0].id,null));
 const closed=c.mergedWorkspace(researched,run('data')).history[0];
 assert.equal(c.lifeTasks(closed).length,0);
 assert.equal(closed.followUpPlan.cancelled,true);
});

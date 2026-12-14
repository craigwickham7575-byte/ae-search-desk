const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const script=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8').split('<script>')[1].split('</script>')[0].split("load();$('archiveSearch')")[0];
function setup(status='Applied'){
 const row={id:'app',sourceJobId:'post',company:'Example',role:'AE',dateApplied:'2025-03-01',
  status,isRejected:status==='Rejected',archived:status==='Archived',editedAt:'2025-03-02',notes:'Original correspondence'};
 const state={history:[row],jobs:[{...row,id:'post',sourceJobId:undefined,preparationRequestedAt:'2025-02-24'}]};
 const ctx=vm.createContext({state,document:{getElementById(){return {addEventListener(){}}},addEventListener(){}},
  window:{addEventListener(){}},URL,setInterval(){},structuredClone,alert(){}});
 vm.runInContext(script+'\ndata=state;closeModal=()=>{};draw=()=>reconcileApplications(data);',ctx);
 return {ctx,state};
}
function mergeBoth(ctx,a,b,check){
 for(const [remote,local] of [[a,b],[b,a]]){
  const result=ctx.mergedWorkspace(structuredClone(remote),structuredClone(local));
  assert.equal(result.history.length,1);assert.equal(result.jobs.length,1);
  check(result.history[0],result.jobs[0]);
 }
}
for(const status of ['Rejected','Withdrawn','Closed','Archived']){
 test('Reactivate '+status+' in place and resist a stale prior outcome',()=>{
  const {ctx,state}=setup(status);
  Object.assign(state.history[0],{followUp:'2025-03-08',responseSummary:'First outcome',interviewDate:'2025-03-04',lastFollowUpAt:'2025-03-03'});
  const stale=structuredClone(state);
  assert.match(ctx.archiveRows(state.history,true),/Reactivate application/);
  assert.ok(ctx.reactivateApplication('app'));assert.equal(ctx.reactivateApplication('app'),false);
  stale.history[0].editedAt=stale.jobs[0].editedAt='2099-01-01';
  mergeBoth(ctx,state,stale,(h,j)=>{
   assert.equal(ctx.historyGroup(h),'active');assert.equal(j.status,'Applied');
   assert.equal(h.dateApplied,'2025-03-01');assert.equal(h.responseSummary,'First outcome');
   assert.equal(j.preparationRequestedAt,'2025-02-24');assert.equal(h.sourceJobId,j.id);
   assert.equal(h.notes,'Original correspondence');assert.equal(h.lastFollowUpAt,'2025-03-03');
   assert.equal(h.lifecycleLog.filter(e=>e.outcome===status).length,1);
   assert.equal(h.interviews.length,1);assert.ok(h.interviews[0].retiredAt);assert.equal(ctx.lifeTasks(h).length,0);
  });
  const restored=structuredClone(state);
  state.history[0].status='Rejected';ctx.reconcileApplications(state);
  mergeBoth(ctx,state,restored,(h,j)=>{assert.equal(h.status,'Rejected');assert.equal(j.status,'Rejected')});
  assert.ok(ctx.reactivateApplication('app'));assert.equal(state.history[0].lifecycleLog.filter(e=>e.outcome).length,2);
 });
}
test('Explicit reactivation never creates a job or a second application for the same vacancy',()=>{
 const {ctx,state}=setup('Rejected');state.jobs=[];state.history.push({...state.history[0],id:'copy'});
 assert.ok(ctx.reactivateApplication('app'));assert.equal(ctx.reactivateApplication('copy'),false);
 assert.equal(state.jobs.length,0);assert.equal(state.history.length,2);
});
test('A later note on an older copy preserves the final reminder, then respects dismissal',()=>{
 const {ctx,state}=setup();
 const stale=structuredClone(state);
 stale.history[0].editedAt='2099-01-01';stale.history[0].notes='Keep this newer note';
 const first=ctx.lifeTasks(state.history[0])[0];
 assert.ok(ctx.lifeAction(state.history[0],first.id,'2025-03-10'));
 mergeBoth(ctx,state,stale,h=>{
  assert.equal(h.notes,'Keep this newer note');assert.equal(h.lastFollowUpAt,'2025-03-10');
  assert.equal(ctx.lifeTasks(h).length,1);assert.equal(ctx.lifeTasks(h)[0].due,'2025-03-17');
 });
 const pending=structuredClone(state);pending.history[0].editedAt='2099-01-01';
 assert.ok(ctx.lifeAction(state.history[0],ctx.lifeTasks(state.history[0])[0].id,null));
 mergeBoth(ctx,state,pending,h=>{assert.equal(ctx.lifeTasks(h).length,0);assert.equal(h.followUp,'')});
});
test('A response beats a stale reminder and keeps later unrelated notes',()=>{
 const {ctx,state}=setup(),stale=structuredClone(state);
 stale.history[0].editedAt='2099-01-01';stale.history[0].notes='New note';
 const h=state.history[0];ctx.lifeCancel(h,'Response');h.responseSummary='Please arrange a call';ctx.lifeLog(h,'Response recorded');
 mergeBoth(ctx,state,stale,row=>{
  assert.equal(row.notes,'New note');assert.equal(row.responseSummary,h.responseSummary);assert.equal(ctx.lifeTasks(row).length,0);
 });
});

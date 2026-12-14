const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const start=source.lastIndexOf("load();$('archiveSearch')");
assert.ok(start>0);

function dashboard() {
 const fields=new Map();
 function element(id){
  if(!fields.has(id))fields.set(id,{value:'',addEventListener(){},innerHTML:'',textContent:''});
  return fields.get(id);
 }
 const ctx=vm.createContext({
  document:{getElementById:element,addEventListener(){}}, window:{addEventListener(){}},
  URL, setInterval(){}, structuredClone
 });
 vm.runInContext(source.slice(0,start),ctx);
 const job={company:'Sample Company',id:'a',role:'Commercial AE',url:'https://jobs.example.org/position/a',
  dateApplied:'2026-12-10',followUp:'2026-12-17',status:'Applied',isApplied:true,notes:'Keep this record.'};
 const history={...job,id:'history-a',sourceJobId:'a',status:'Rejected',followUpPlan:{ready:true,body:'Earlier draft'}};
 const state={jobs:[job],history:[history]};
 ctx.workspace=state;
 vm.runInContext('data=workspace',ctx);
 return {ctx,state,job,history,element};
}

test('the recorded rejection wins, the cancelled date stays available for audit, and history is searchable',()=>{
 const {ctx,state,job,history,element}=dashboard();
 ctx.reconcileApplications(state);
 for(const row of [history,job]){
  assert.equal(row.status,'Rejected');
  assert.equal(row.dateApplied,'2026-12-10');
  assert.equal(row.followUp,'');
  assert.equal(row.cancelledFollowUp,'2026-12-17');
  assert.equal(row.notes,'Keep this record.');
 }
 assert.equal(job.isApplied,false);
 assert.equal(job.isRejected,true);
 assert.equal(history.followUpPlan.ready,false);
 assert.equal(history.followUpPlan.body,'Earlier draft');
 assert.equal(ctx.followUpItems().length,0);
 assert.equal(ctx.automaticShortlist().length,0);
 assert.equal(ctx.workflowApproved(job),false);
 assert.equal(ctx.workflowReady(job),false);
 for(const query of ['Sample','Rejected']){
  element('historySearch').value=query;
  ctx.drawHistory();
  assert.doesNotMatch(element('historyRows').innerHTML,/Sample Company/);
  assert.equal(element('historyCount').textContent,'0 of 0 active applications');
  element('archiveSearch').value=query;
  ctx.drawWorkflow();
  assert.match(element('archivedHistoryRows').innerHTML,/Sample Company/);
  assert.match(element('archivedHistoryRows').innerHTML,/Rejected/);
  assert.match(element('archivedHistoryRows').innerHTML,/Follow-ups cancelled/);
  assert.doesNotMatch(element('archivedHistoryRows').innerHTML,/17 Dec/);
 }
 const previous=JSON.stringify(state);
 ctx.reconcileApplications(state);
 assert.equal(JSON.stringify(state),previous);
});

test('a rejection recorded in the vacancy tracker updates only the matching application',()=>{
 const {ctx,state,job,history}=dashboard();
 history.status='Applied';
 job.isRejected=true;
 state.history.push({...history,id:'other',sourceJobId:'b',role:'Another role',url:'https://jobs.example.org/position/b'});
 state.jobs.push({...job,id:'b',isRejected:false,role:'Another role',url:'https://jobs.example.org/position/b'});
 const archived={...history,id:'archived',archived:true,sourceJobId:'old'};
 state.history.push(archived);
 ctx.reconcileApplications(state);
 assert.equal(history.status,'Rejected');
 assert.equal(state.history[1].status,'Applied');
 assert.equal(state.jobs[1].status,'Applied');
 assert.equal(archived.status,'Applied');
 assert.deepEqual(Array.from(ctx.followUpItems(),h=>h.id),['other']);
});

test('later edits on a stale device cannot re-open a rejection, in either merge direction',()=>{
 const {ctx,state}=dashboard();
 const stale=structuredClone(state);
 for(const row of [...stale.history,...stale.jobs]){
  row.status='Applied';row.editedAt='2035-01-02T00:00:00Z';
 }
 ctx.reconcileApplications(state);
 for(const [first,second] of [[state,stale],[stale,state]]){
  const merged=ctx.mergedWorkspace(first,second);
  assert.equal(merged.jobs.length,1);
  assert.equal(merged.history.length,1);
  assert.equal(merged.history[0].status,'Rejected');
  assert.equal(merged.jobs[0].status,'Rejected');
  assert.equal(merged.history[0].followUp,'');
 }
});

test('an orphaned rejected vacancy gets just one history entry, retaining the source document link',()=>{
 const {ctx,state,job}=dashboard();
 state.history=[];
 job.status='Rejected';
 ctx.reconcileApplications(state);
 ctx.reconcileApplications(state);
 assert.equal(state.history.length,1);
 assert.equal(ctx.linkedVacancy(state.history[0]),job);
 assert.equal(ctx.documentTargets().length,1);
 assert.equal(ctx.documentTargets()[0].key,'job:a');
 const rendered=ctx.archiveRows(state.history,true);
 assert.match(rendered,/Keep this record/);
 assert.match(rendered,/data-open="a"/);
 assert.ok(ctx.matchesArchiveSearch(state.history[0],true,'keep this record'));
});

test('active history, overview count and separately searchable outcomes share one partition and retain links',()=>{
 const {ctx,state,element}=dashboard();
 const row=(id,status,extra={})=>({id,company:'Employer '+id,role:'AE',status,...extra});
 const active=['Applied','Awaiting reply','Interview scheduled','Recruiter replied','Reported applied','Interview completed','Offer','On hold'];
 state.history=active.map((status,i)=>row('active-'+i,status));
 const extra=[
  row('rejected','Rejected',{responseSummary:'They promoted an internal candidate.',followUpPlan:{ready:false}}),
  row('withdrawn','Withdrawn',{responseSummary:'Working arrangements changed.'}),
  row('archived','Applied',{archived:true,dateApplied:'2026-10-01'}),
  row('hired','Hired'),row('closed','Closed'),row('flagged','Interview scheduled',{isRejected:true}),
  row('prepared','Prepared, unconfirmed'),row('unknown','Unclassified'),row('old-progress','Recruiter replied',{sourceJobId:'old-job'})
 ];
 state.history.push(...extra);
 state.jobs=[{id:'old-job',company:'Employer old-progress',role:'AE',status:'Withdrawn'}];
 const snapshot=JSON.stringify(state);
 ctx.drawWorkflow();ctx.drawHistory();
 const ids=scope=>[...element(scope).innerHTML.matchAll(/data-history="([^"]+)"/g)].map(match=>match[1]).sort();
 assert.equal(element('historyCount').textContent,'8 active applications');
 assert.deepEqual(ids('historyRows'),active.map((_,i)=>'active-'+i));
 assert.match(element('workflowHome').innerHTML,/data-goto="history"[^]*?class="count">8</);
 assert.deepEqual(ids('archivedHistoryRows'),['archived','closed','flagged','hired','old-progress','rejected','withdrawn']);
 assert.deepEqual(ids('otherHistoryRows'),['prepared','unknown']);
 for(const [filter,expected] of [['rejected',['flagged','rejected']],['withdrawn',['old-progress','withdrawn']],['archived',['archived']],['otherClosed',['closed','hired']]]){
  element('archiveHistoryFilter').value=filter;ctx.drawWorkflow();
  assert.deepEqual(ids('archivedHistoryRows'),expected);
 }
 element('archiveHistoryFilter').value='any';element('archiveSearch').value='internal candidate';ctx.drawWorkflow();
 assert.deepEqual(ids('archivedHistoryRows'),['rejected']);
 assert.match(element('archivedHistoryRows').innerHTML,/data-open-docs-history="rejected"/);
 assert.match(element('archivedHistoryRows').innerHTML,/They promoted an internal candidate/);
 element('historySearch').value='Withdrawn';ctx.drawHistory();
 assert.deepEqual(ids('historyRows'),[]);
 assert.equal(element('historyCount').textContent,'0 of 8 active applications');
 assert.deepEqual(Array.from(ctx.followUpItems(),h=>h.id).sort(),['active-0','active-1','active-4'],
  'Only pending applications need a routine chase. A reply, progression or hold cancels it.');
 assert.equal(JSON.stringify(state),snapshot,'classification, filtering and links preserve the stored records');
});

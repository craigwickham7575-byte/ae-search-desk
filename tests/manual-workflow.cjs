const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function vacancy(id, company, fitScore) {
 const url = 'https://vacancies.example.invalid/postings/' + id;
 return {
  id, company, fitScore, url, editedAt:'2030-01-01T12:00:00.000Z', role:'Account Executive', status:'Reviewing', shortlisted:false,
  employment:'Permanent', pattern:'Remote', location:'UK', salaryMin:50000, salaryVerified:true,
  evidenceQuestions:[{id:'example-question',question:'Describe a sale.',answer:''}],
  initialVerification:{
   checkedAt:'2026-01-02 10:00:00.123456+00', sourceUrl:url, liveApplication:true,
   jobDescription:'Own discovery, negotiate contracts and close new accounts.',
   fitRationale:'The role owns the full sales cycle.', fitAssessed:true, historyChecked:true,
   employment:'confirmed', workingPattern:'confirmed', salary:'confirmed', recruitmentRoute:'Direct employer'
  }
 };
}

function privateStore() {
 const store = {row:{content:{jobs:[],history:[]},updated_at:'2026-01-01T00:00:00Z'},files:[],receiptReads:0};
 store.from = table => {
  let update,columns;
  const filters = {};
  const query = {
   select(fields){columns=fields; return this;},
   eq(key,value){filters[key]=value; return this;},
   update(value){assert.equal(table,'ae_workspace'); update=value; return this;},
   async maybeSingle(){
    assert.equal(table,'ae_workspace');
    assert.equal(filters.user_id,'fixture-owner');
    if(!update) {
     if(store.holdNextRead){
      const gate=store.holdNextRead;
      delete store.holdNextRead;
      await gate;
     }
     if(columns==='content'){
      store.receiptReads++;
      if(store.failReceipt) return {error:{message:'Fixture readback unavailable'}};
     }
     return {data:structuredClone(store.row)};
    }
    const approvalWrite=update.content.jobs.some(j=>j.status==='Approved for preparation');
    if(approvalWrite && store.beforeApprovalWrite){
     const change=store.beforeApprovalWrite;
     delete store.beforeApprovalWrite;
     change(store.row.content);
     store.row.updated_at=new Date(Date.parse(store.row.updated_at)+1).toISOString();
    }
    if(approvalWrite && store.failApprovalWrite) return {error:{message:'Fixture write unavailable'}};
    if(filters.updated_at!==store.row.updated_at) return {data:null};
    assert.equal(filters.updated_at,store.row.updated_at);
    store.row=structuredClone(update);
    return {data:{updated_at:store.row.updated_at}};
   },
   then(resolve,reject){
    assert.equal(table,'ae_documents');
    assert.equal(filters.user_id,'fixture-owner');
    const docs=store.files.filter(f=>f.job_id===filters.job_id);
    return Promise.resolve({data:structuredClone(docs)}).then(resolve,reject);
   }
  };
  return query;
 };
 return store;
}

function browserStorage() {
 const values=new Map();
 return {
  getItem:key=>values.get(key)??null,
  setItem:(key,value)=>values.set(key,String(value))
 };
}

function dashboard(feed,store,storage=browserStorage()) {
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const script=html.split('<script>')[1].split('</script>')[0];
 const boundary=script.lastIndexOf("load();$('archiveSearch')");
 assert.ok(boundary>0,'found dashboard startup boundary');
 const elements=new Map(), alerts=[],confirmations=[];
 function element(id) {
  if(!elements.has(id))elements.set(id,{
   value:'',textContent:'',dataset:{},style:{},addEventListener(){},setAttribute(){},classList:{contains:()=>true,remove(){},add(){}}
  });
  return elements.get(id);
 }
 // A fixed clock makes consecutive stage writes exercise the same-millisecond sync case.
 class FixtureDate extends Date {
  constructor(...args){ super(...(args.length?args:[FixtureDate.now()])); }
  static now(){ return Date.UTC(2030,0,1,12); }
 }
 const ctx=vm.createContext({Date:FixtureDate,
  document:{getElementById:element,addEventListener(){}},window:{addEventListener(){}},
  setInterval(){},clearTimeout,setTimeout(){},structuredClone,URL,localStorage:storage,location:{protocol:'https:'},
  fetch:async()=>({ok:true,json:async()=>({jobs:structuredClone(feed),generatedAt:'2026-01-02'})}),
  alert:message=>alerts.push(message),confirm:message=>{confirmations.push(message);return true;},store
 });
 const run=code=>vm.runInContext(code,ctx);
 run(script.slice(0,boundary));
 // The DOM shell is simulated. All vacancy transitions, file checks and private sync run as shipped.
 run(`data={jobs:[],history:[]}; cloudUser={id:'fixture-owner'}; cloudClient=store; cloudEnabled=true;
      draw=()=>save(); openJob=id=>{activeEdit=id;}; refreshPackViews=()=>{};`);
 return {ctx,run,element,alerts,confirmations,storage};
}

test('researched discovery to Craig approval, Sophie handoff, Alex review and ready to apply',async()=>{
 const primary=vacancy('candidate-a','Fixture employer A',92);
 const second=vacancy('candidate-b','Fixture employer B',76);
 const belowFloor={...vacancy('below-floor','Fixture employer C',99),salaryMin:20000};
 const store=privateStore();
 const {ctx,run,element,alerts}=dashboard([second,belowFloor,primary],store);
 const job=()=>run("data.jobs.find(j=>j.id==='candidate-a')");
 const storedJob=()=>store.row.content.jobs.find(j=>j.id===primary.id);
 const packAction=key=>ctx.recordPackAction({dataset:{packAction:key,packJob:primary.id}});

 await ctx.syncPublishedFeed();
 assert.deepEqual(Array.from(ctx.automaticShortlist(),j=>j.id),[primary.id,second.id]);
 assert.equal(job().shortlisted,false);
 assert.equal(ctx.preparationButtonState(job()).disabled,false);

 ctx.openJob(primary.id);
 await ctx.approvePreparationFromForm(job(),{disabled:false});
 assert.equal(storedJob().status,'Approved for preparation');
 assert.equal(storedJob().evidenceQuestions[0].answer,'');
 assert.equal(store.files.length,0);
 assert.equal(ctx.workflowReady(job()),false);

 for(const type of ['CV','Cover letter']){
  for(const ext of ['docx','pdf']){
   const index=store.files.length,id='file-'+index;
   store.files.push({id,job_id:'job:'+primary.id,doc_type:type,original_name:type+'.'+ext,file_size:40123});
   element('pack-file-'+index).value=id;
  }
 }
 await ctx.currentPackFiles(primary.id);
 assert.equal(ctx.workflowReady(job()),false,'file delivery must not release a pack');
 await packAction('handoff');
 assert.equal(storedJob().status,'Awaiting Alex QA');
 assert.equal(ctx.workflowReady(job()),false);
 assert.equal(storedJob().packReviewLog[0].fileIds.length,4);

 element('pack-review-note').value='Independent QA fixture 001';
 await packAction('release');
 assert.deepEqual(alerts,[]);
 assert.equal(storedJob().status,'Ready for Application');
 assert.equal(ctx.workflowReady(job()),true);
 assert.deepEqual(Array.from(storedJob().packReviewLog,e=>e.decision),['prepared','pass']);
 assert.equal(store.row.content.history.length,0,'manual application submission is separate');

 store.files.pop();
 await ctx.currentPackFiles(primary.id);
 assert.equal(ctx.workflowReady(job()),false,'a missing reviewed file invalidates the release');
 assert.equal(ctx.workflowApproved(job()),true,'the role remains available for a new handoff');
});

test('manual preparation preserves research, vacancy and release checks independently',()=>{
 const {ctx,run}=dashboard([],privateStore());
 const fixture=vacancy('a','Fixture employer',85);
 ctx.fixture=fixture;
 run('data.jobs=[fixture]; data.history=[];');
 const research=fixture.initialVerification;
 for(const label of ['Contract type unconfirmed','Contract details unknown','Contract type: not disclosed']){
  fixture.employment=label;assert.equal(ctx.preparationButtonState(fixture).disabled,false,label);
 }
 for(const label of ['Contract','Contract type: fixed-term','6-month contract','Temporary']){
  fixture.employment=label;assert.equal(ctx.preparationButtonState(fixture).disabled,true,label);
 }
 fixture.employment='Permanent';
 delete fixture.initialVerification;
 assert.equal(ctx.preparationButtonState(fixture).disabled,false);
 assert.equal(ctx.intakeCanAdvance(fixture),false);
 assert.equal(ctx.automaticShortlist().length,0);
 assert.ok(ctx.releaseBlockers(fixture).length);
 fixture.initialVerification=research;
 assert.equal(ctx.automaticShortlist().length,1);
 fixture.vacancyChecks=['Obtain written pay split','Deadline may have passed','Possible repost','Which days are expected?',fixture.evidenceQuestions[0].question];
 assert.equal(ctx.openRecordedVacancyChecks(fixture).length,4);
 assert.equal(ctx.preparationButtonState(fixture).disabled,false);
 assert.ok(ctx.releaseBlockers(fixture).length);
 research.resolvedVacancyChecks=[...fixture.vacancyChecks];
 assert.equal(ctx.openRecordedVacancyChecks(fixture).length,4,'source-backed resolution is required');
 research.eligibilityNote='The recruiter confirmed the recorded terms and distinct live posting.';
 assert.equal(ctx.openRecordedVacancyChecks(fixture).length,0);
 assert.equal(ctx.releaseBlockers(fixture).length,0);
 fixture.pattern='Hybrid';fixture.salaryMin=60000;fixture.location='London, Ontario, Canada';
 assert.equal(ctx.verifiedWorkLocation(fixture),false);
 fixture.location='London, UK';assert.equal(ctx.verifiedWorkLocation(fixture),true);
 fixture.pattern='Remote';fixture.patternDetail='Three days in the office each week';fixture.location='UK';
 assert.equal(ctx.verifiedWorkLocation(fixture),false);assert.equal(ctx.preparationButtonState(fixture).disabled,false);
 research.locationEligible=true;assert.equal(ctx.verifiedWorkLocation(fixture),true);
 fixture.applicationClosed=true;assert.equal(ctx.preparationButtonState(fixture).disabled,true);
 delete fixture.applicationClosed;
 run("data.history=[{id:'application',company:fixture.company,role:fixture.role,url:fixture.url,status:'Applied'}]");
 assert.equal(ctx.preparationButtonState(fixture).disabled,true);
});


function approvalFixture() {
 const role=vacancy('one-click','Fixture employer D',85);
 role.salaryVerified=false;
 role.salaryMin=null;
 role.initialVerification.salary='not disclosed';
 const store=privateStore();
 store.row.content.jobs=[structuredClone(role)];
 const ui=dashboard([],store);
 return {role,store,ui};
}

const verifiedReceipt=/Approval saved\..*Sophie’s preparation queue/;
function feedback(ui){return ui.element('preparationFeedback').textContent;}

async function openSavedRole(ui) {
 assert.equal(await ui.ctx.cloudSynchronize(),true);
 const job=ui.run("data.jobs.find(j=>j.id==='one-click')");
 ui.ctx.openJob(job.id);
 return job;
}

test('one click records an eligible role with outstanding checks, verifies it and survives a new session',async()=>{
 const {store,ui}=approvalFixture();
 const job=await openSavedRole(ui);
 assert.equal(ui.ctx.preparationButtonState(job).disabled,false);
 let finishRead;
 store.holdNextRead=new Promise(resolve=>{finishRead=resolve;});
 const pending=ui.ctx.approvePreparationFromForm(job,{});
 assert.equal(job.status,'Approved for preparation','one click changes the local stage before the pending cloud read');
 assert.equal(store.row.content.jobs[0].status,'Reviewing');
 assert.doesNotMatch(feedback(ui),verifiedReceipt,'no success receipt while persistence is pending');
 finishRead();
 await pending;
 assert.ok(store.row.content.jobs[0].preparationRequestedAt);
 assert.equal(store.receiptReads,1,'the saved transition is read back independently');
 assert.match(feedback(ui),verifiedReceipt);
 assert.deepEqual(ui.alerts,[]);
 assert.deepEqual(ui.confirmations,[]);
 const checked=store.row.content.jobs[0];
 assert.ok(checked.preparationApprovalChecks.length);
 assert.equal(checked.evidenceQuestions[0].answer,'');
 assert.equal(checked.pendingPreparationBasis,undefined);
 assert.equal(store.files.length,0);
 assert.equal(store.row.content.history.length,0);

 const reopened=dashboard([],store);
 const saved=await openSavedRole(reopened);
 assert.equal(saved.preparationRequestedAt,checked.preparationRequestedAt);
 assert.equal(reopened.ctx.workflowApproved(saved),true);
 assert.equal(reopened.ctx.preparationButtonState(saved).disabled,true);
 assert.equal(reopened.ctx.automaticShortlist().length,0);
});

test('a duplicate recorded during the approval write prevents a successful receipt',async()=>{
 const {role,store,ui}=approvalFixture();
 const job=await openSavedRole(ui);
 store.beforeApprovalWrite=workspace=>{
  workspace.history.push({id:'other-application',company:role.company,role:role.role,url:role.url,status:'Applied'});
 };
 await ui.ctx.approvePreparationFromForm(job,{});
 assert.equal(store.row.content.history.length,1);
 assert.equal(store.row.content.jobs[0].status,'Reviewing');
 assert.equal(store.row.content.jobs[0].preparationRequestedAt,undefined);
 assert.doesNotMatch(feedback(ui),verifiedReceipt);
 assert.match(feedback(ui),/changed|not confirmed|duplicate/i);
 assert.deepEqual(ui.alerts,[]);
 assert.deepEqual(ui.confirmations,[]);
});

test('a withdrawal on another device before the click is preserved',async()=>{
 const {store,ui}=approvalFixture();
 const opened=await openSavedRole(ui);
 store.row.content.jobs[0].status='Withdrawn';
 store.row.content.jobs[0].editedAt='2030-01-01T12:00:01Z';
 store.row.updated_at='2030-01-01T12:00:01Z';
 await ui.ctx.approvePreparationFromForm(opened,{});
 assert.equal(store.row.content.jobs[0].status,'Withdrawn');
 assert.equal(store.row.content.jobs[0].preparationRequestedAt,undefined);
 assert.doesNotMatch(feedback(ui),verifiedReceipt);
 assert.match(feedback(ui),/changed|not confirmed|withdraw/i);
 assert.deepEqual(ui.alerts,[]);
 assert.deepEqual(ui.confirmations,[]);
});

for(const [fault,persisted] of [['failApprovalWrite',false],['failReceipt',true]]) {
 test(fault+' leaves approval unverified in the UI',async()=>{
  const {store,ui}=approvalFixture();
  const job=await openSavedRole(ui);
  store[fault]=true;
  await ui.ctx.approvePreparationFromForm(job,{});
  assert.equal(store.row.content.jobs[0].status,persisted?'Approved for preparation':'Reviewing');
  assert.doesNotMatch(feedback(ui),verifiedReceipt);
  assert.match(feedback(ui),/could not verify|could not be verified/i);
  assert.deepEqual(ui.alerts,[]);
  assert.deepEqual(ui.confirmations,[]);
 });
}

test('a local-only approval survives reload and identifies its local scope',async()=>{
 const {ui,store}=approvalFixture();
 const job=await openSavedRole(ui);
 ui.run('cloudEnabled=false;cloudUser=null;');
 await ui.ctx.approvePreparationFromForm(job,{});
 assert.match(feedback(ui),/saved in this browser/i);
 assert.doesNotMatch(feedback(ui),verifiedReceipt);
 assert.equal(store.row.content.jobs[0].status,'Reviewing');
 const reopened=dashboard([],store,ui.storage);
 reopened.run('cloudEnabled=false;cloudUser=null;load();');
 assert.equal(reopened.run('data.jobs[0].status'),'Approved for preparation');
 assert.deepEqual(ui.alerts,[]);
 assert.deepEqual(ui.confirmations,[]);
});


test('an unavailable browser store prevents a local-only success receipt',async()=>{
 const {store,ui}=approvalFixture();
 const job=await openSavedRole(ui);
 ui.run('cloudEnabled=false;cloudUser=null;');
 ui.storage.setItem=()=>{throw new Error('Storage unavailable');};
 await ui.ctx.approvePreparationFromForm(job,{});
 assert.match(feedback(ui),/could not be verified in browser storage/i);
 assert.equal(store.row.content.jobs[0].status,'Reviewing');
 assert.deepEqual(ui.alerts,[]);
 assert.deepEqual(ui.confirmations,[]);
});

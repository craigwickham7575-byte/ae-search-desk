const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {isDeepStrictEqual}=require('node:util');
const { webcrypto,createHash } = require('node:crypto');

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
 const store = {bytes:new Map(),row:{content:{jobs:[],history:[]},updated_at:'2026-01-01T00:00:00Z'},files:[],receiptReads:0};
 // The assessed handoff and the owner's release are separate private records.
 const assessments=new Map(),releases=new Map();
 const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
 const jobById=id=>store.row.content.jobs.find(j=>j.id===id);
 const matchBytes=(id,h)=>h.fileIds.length===Object.keys(h.files).length&&
  h.fileIds.every((fid,i)=>store.files.some(f=>f.id===fid&&f.job_id==='job:'+id&&f.user_id==='fixture-owner')&&
   store.bytes.has(fid)&&sha(store.bytes.get(fid))===Object.values(h.files)[i]);
 store.recordAssessment=(id,note)=>{
  assert.ok(note.trim());
  const job=jobById(id),handoff=job.packReviewLog.at(-1);
  assert.equal(job.status,'Awaiting Alex QA');
  assert.equal(handoff.decision,'prepared');
  assert.ok(matchBytes(id,handoff));
  const evidence=structuredClone({note,prepared:job});
  assessments.set(id,{...evidence,manifest:sha(JSON.stringify(evidence))});
 };
 const allowed=job=>{
  const evidence=assessments.get(job.id);
  if(!evidence||job.status!=='Ready for Application')return false;
  const {prepared,note}=evidence,handoff=prepared.packReviewLog.at(-1),pass=job.packReviewLog.at(-1);
  if(pass?.decision!=='pass'||pass.reviewNote!==note||!matchBytes(job.id,handoff))return false;
  const expected={...prepared,status:'Ready for Application',editedAt:pass.recordedAt,preparationDeliveredAt:pass.recordedAt,
   packReviewLog:[...prepared.packReviewLog,{...handoff,decision:'pass',recordedAt:pass.recordedAt,reviewNote:note,
    termsKey:pass.termsKey,passedChecks:pass.passedChecks}]};
  return isDeepStrictEqual(structuredClone(job),structuredClone(expected));
 };
 const confirmed=job=>{
  const release=releases.get(job.id);
  return release&&allowed(job)&&release.manifest===assessments.get(job.id).manifest&&
   isDeepStrictEqual(release.decision,structuredClone(job.packReviewLog.at(-1)));
 };
 store.rpc=async(name,{p_job:id,p_event:event,p_expected_at:expected})=>{
  const job=jobById(id);
  if(name==='ae_release_pack'){
   if(!event||job?.status!=='Awaiting Alex QA'||expected!==store.row.updated_at)return {error:{message:'Handoff changed'}};
   const proposed=structuredClone({...job,status:'Ready for Application',editedAt:event.recordedAt,
    preparationDeliveredAt:event.recordedAt,packReviewLog:[...job.packReviewLog,event]});
   if(!allowed(proposed))return {error:{message:'No matching review'}};
   Object.assign(job,proposed);
   store.row.updated_at=new Date(Date.parse(store.row.updated_at)+1).toISOString();
   releases.set(id,{release_by:'fixture-owner',review_reference:assessments.get(id).note,
    manifest:assessments.get(id).manifest,decision:structuredClone(event)});
  }else{
   assert.equal(name,'ae_confirm_pack');
   if(store.holdConfirmation)await store.holdConfirmation;
  }
  if(!job||!confirmed(job))return {data:null};
  const handoff=job.packReviewLog.at(-2);
  const proof=structuredClone({approved:true,job_id:id,owner_id:'fixture-owner',approval:job.preparationRequestedAt,
   revision:handoff.tailoringRef,handoff,...releases.get(id)});
  if(store.staleApproval)proof.approval='2020-01-01T00:00:00Z';
  store.corruptProof?.(name,proof);
  return {data:proof};
 };
 store.from = table => {
  let update,columns;
  const filters = {};
  const query = {
   select(fields){columns=fields; return this;},
   eq(key,value){filters[key]=value; return this;},
   update(value){assert.equal(table,'ae_workspace'); update=value; return this;},
   async maybeSingle(){
    if(table==='ae_documents'){
     assert.equal(filters.user_id,'fixture-owner');
     const bytes=store.bytes.get(filters.id);
     return {data:bytes?{content_base64:bytes.toString('base64')}:null};
    }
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
    for(const job of update.content.jobs){
     if(job.status==='Ready for Application'&&!confirmed(job))return {error:{message:'No matching owner release'}};
    }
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
 const ctx=vm.createContext({Date:FixtureDate,crypto:webcrypto,Blob,atob,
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

// Synthetic containers exercise the browser readback and signatures. Font and extraction QA is independent.
function addFile(store,jobId,slot) {
 const [label,ext]=slot.split('.');
 const type=label==='cv'?'CV':'Cover letter';
 const id='file-'+store.files.length;
 const bytes=Buffer.from(ext==='pdf'?'%PDF-1.7\n'+slot+'\n%%EOF\n':'PK\x03\x04'+slot);
 store.bytes.set(id,bytes);
 store.files.push({id,job_id:'job:'+jobId,doc_type:type,original_name:type+'.'+ext,file_size:bytes.length,user_id:'fixture-owner'});
 return id;
}

test('researched discovery to Craig approval, Sophie handoff, Alex review, Craig release and ready to apply',async()=>{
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

 element('pack-file-0').value=addFile(store,primary.id,'cv.pdf');
 assert.deepEqual(Array.from(ctx.packFormats(job()),x=>x.slot),['cv.pdf']);
 element('pack-tailoring-ref').value='Private recipe reference 1';
 await ctx.currentPackFiles(primary.id);
 assert.equal(ctx.workflowReady(job()),false,'file delivery must not release a pack');
 await packAction('handoff');
 assert.equal(storedJob().status,'Awaiting Alex QA');
 assert.equal(ctx.workflowReady(job()),false);
 assert.equal(storedJob().packReviewLog[0].fileIds.length,1);
 assert.equal(storedJob().packReviewLog[0].files['cv.pdf'],createHash('sha256').update(store.bytes.get('file-0')).digest('hex'));
 assert.equal(storedJob().packReviewLog[0].tailoringRef,'Private recipe reference 1');

 element('pack-review-note').value='Independent QA fixture 001';
 store.recordAssessment(primary.id,'Independent QA fixture 001');
 await packAction('release');
 assert.deepEqual(alerts,[]);
 assert.equal(storedJob().status,'Ready for Application');
 assert.equal(ctx.workflowReady(job()),true);
 assert.deepEqual(Array.from(storedJob().packReviewLog,e=>e.decision),['prepared','pass']);
 assert.equal(store.row.content.history.length,0,'manual application submission is separate');

 const reloaded=dashboard([],store);
 await reloaded.ctx.cloudSynchronize();
 const persisted=reloaded.run("data.jobs.find(j=>j.id==='candidate-a')");
 assert.equal(reloaded.ctx.workflowReady(persisted),false,'a fresh session must verify the private files');
 await reloaded.ctx.currentPackFiles(primary.id);
 assert.equal(reloaded.ctx.workflowReady(persisted),true,'one CV PDF, review evidence and owner release survive reload');
 const prior=Buffer.from(store.bytes.get('file-0'));
 store.bytes.get('file-0')[10] ^= 1;
 await reloaded.ctx.currentPackFiles(primary.id);
 assert.equal(reloaded.ctx.workflowReady(persisted),false,'same-size byte change invalidates the release');
 store.bytes.set('file-0',prior);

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
 assert.equal(ctx.releaseResearchChecks(fixture).length,0);
 assert.match(ctx.releaseBlockers(fixture).join(' '),/approval is missing/,'research alone does not constitute approval');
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

async function packFixture(requirements={}) {
 const store=privateStore(),id='pack-review';
 const job={...vacancy(id,'Synthetic pack employer',88),status:'Approved for preparation',preparationRequestedAt:'2029-01-01T00:00:00Z',word_requirements:requirements,cover_letter_requirement:'Required by employer in the application form'};
 store.row.content.jobs=[job];
 const ui=dashboard([],store);
 await ui.ctx.cloudSynchronize();
 const current=()=>ui.run('data.jobs[0]');
 const action=key=>ui.ctx.recordPackAction({dataset:{packAction:key,packJob:id}});
 const select=slot=>{
  const index=store.files.length;
  ui.element('pack-file-'+index).value=addFile(store,id,slot);
 };
 ui.element('pack-tailoring-ref').value='Private instructions for '+id;
 ui.element('pack-review-note').value='Verified QA record for '+id;
 return {...ui,current,action,select,store};
}

for(const [route,extra] of [['CV DOCX',['cv.docx']],['Cover letter DOCX',['letter.docx']],['Both DOCX files',['cv.docx','letter.docx']]]){
 test('Word is added only with employer evidence and cannot replace either PDF — '+route,async()=>{
  const reason='Confirmed in the employer application form';
  const f=await packFixture(Object.fromEntries(extra.map(k=>[k,reason])));
  const form={};
  assert.equal(f.ctx.saveWordRequirements(form,route,''),false);
  assert.equal(f.ctx.saveWordRequirements(form,route,reason),true);
  assert.equal(f.ctx.packRequestKey({...f.current(),...form}),f.ctx.packRequestKey(f.current()));
  assert.deepEqual(Array.from(f.ctx.packFormats(f.current()),fmt=>fmt.slot),['cv.pdf','letter.pdf',...extra]);
  f.select('cv.pdf');f.select('letter.pdf');
  await f.action('handoff');
  assert.equal(f.current().status,'Approved for preparation');
  assert.match(f.alerts.pop(),/employer-required/);
  extra.forEach(f.select);
  const ids=f.store.files.map(d=>d.id);
  assert.equal(f.ctx.packFilesPresent(f.current(),ids.slice(1),f.store.files),false);
  await f.action('handoff');
  assert.equal(f.current().status,'Awaiting Alex QA');
  f.store.recordAssessment(f.current().id,f.element('pack-review-note').value);
  await f.action('release');
  assert.deepEqual(f.alerts,[]);
  assert.equal(f.ctx.workflowReady(f.current()),true);
  const review=f.current().packReviewLog.at(-1);
  assert.ok(review.passedChecks.includes('requested Word files opened, rendered and matched to the PDFs'));
  assert.equal(Object.keys(review.files).length,2+extra.length);
  f.current().word_requirements={};
  assert.equal(f.ctx.workflowReady(f.current()),false,'changed employer requirement needs fresh review');
 });
}

test('invalid Word routes and legacy catalogue-only decisions fail closed without deleting the history',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 const j=f.current(),docs=f.store.files;
 const ids=docs.map(d=>d.id);
 assert.equal(f.ctx.packFilesPresent(j,ids,docs),true);
 for(const bad of [{ 'cv.docx':' ' },[],null,{'other.docx':'requested'}]){
  assert.equal(f.ctx.packFilesPresent({...j,word_requirements:bad},ids,docs),false);
 }
 for(const mutate of [{user_id:'unrelated'},{job_id:'job:another'},{file_size:0},{original_name:'CV.docx'},{doc_type:'Cover letter'},{mime_type:'text/plain'}]){
  assert.equal(f.ctx.packFilesPresent(j,ids,[{...docs[0],...mutate},docs[1]]),false);
 }
 assert.equal(f.ctx.packFilesPresent(j,[ids[0],ids[0]],docs),false);
 assert.equal(f.ctx.packFilesPresent(j,ids,[...docs,docs[0]]),false);
 const legacy=[addFile(f.store,j.id,'cv.docx'),ids[0],addFile(f.store,j.id,'letter.docx'),ids[1]];
 j.packReviewLog=[{decision:'pass',fileIds:legacy,reviewNote:'Legacy complete',fileVersion:'legacy'}];
 j.status='Ready for Application';
 await f.ctx.currentPackFiles(j.id);
 assert.equal(f.ctx.workflowReady(j),false);
 assert.equal(f.ctx.workflowApproved(j),true);
 assert.ok(legacy.every(id=>f.ctx.reviewedFile([j],id)));
 assert.equal(f.store.files.length,4);
});

test('recipe and independent QA evidence are mandatory, and any byte change after handoff blocks release',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 f.element('pack-tailoring-ref').value='';
 await f.action('handoff');
 assert.match(f.alerts.pop(),/tailoring/);
 f.element('pack-tailoring-ref').value='Verified recipe';
 await f.action('handoff');
 assert.equal(f.current().status,'Awaiting Alex QA');
 f.element('pack-review-note').value='';
 await f.action('release');
 assert.match(f.alerts.pop(),/review reference/);
 f.element('pack-review-note').value='Review complete';
 f.store.bytes.get('file-0')[10]^=1;
 await f.action('release');
 assert.match(f.alerts.pop(),/file changed/);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 await f.action('return');
 assert.equal(f.current().status,'Approved for preparation');
 assert.equal(f.current().packReviewLog.length,2);
});

test('wrong file signature, identical content and a missing private blob all block handoff',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 const one=f.store.bytes.get('file-0');
 f.store.bytes.set('file-0',Buffer.alloc(one.length));
 await f.action('handoff');
 assert.match(f.alerts.pop(),/file structure/);
 f.store.bytes.set('file-0',one);
 f.store.bytes.set('file-1',one);
 f.store.files[1].file_size=one.length;
 await f.action('handoff');
 assert.match(f.alerts.pop(),/distinct/);
 f.store.bytes.delete('file-0');
 await f.action('handoff');
 assert.match(f.alerts.pop(),/No private file content/);
 assert.equal(f.current().status,'Approved for preparation');
});

test('a local release attempt without server QA stays held after navigation and reload',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 await f.action('handoff');
 const id=f.current().id,before=structuredClone(f.store.row.content);
 await f.action('release');
 assert.match(f.alerts.pop(),/server.*confirm|remains in QA/i);
 assert.deepEqual(f.store.row.content,before);
 assert.equal(f.current().status,'Awaiting Alex QA');
 assert.equal(f.current().packReviewLog.at(-1).decision,'prepared');
 await f.ctx.currentPackFiles(id);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 const reload=dashboard([],f.store,f.storage);
 reload.run('load()');
 assert.equal(await reload.ctx.cloudSynchronize(),true);
 await reload.ctx.currentPackFiles(id);
 assert.equal(reload.ctx.workflowReady(reload.run('data.jobs[0]')),false);
 assert.equal(reload.run('data.jobs[0].packReviewLog.at(-1).decision'),'prepared');
});

test('confirmation deadline holds a stored pass and discards a late response',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 await f.action('handoff');
 const id=f.current().id;
 f.store.recordAssessment(id,f.element('pack-review-note').value);
 const timers=new Set();
 f.ctx.setTimeout=(fn,ms)=>{if(ms===8000)timers.add(fn);return fn};
 f.ctx.clearTimeout=fn=>timers.delete(fn);
 let finish,reached;
 const pending=new Promise(resolve=>{reached=resolve});
 f.store.holdConfirmation={then(resolve){finish=resolve;reached()}};
 const request=f.action('release');
 await Promise.race([pending,request.then(()=>assert.fail('Expected a pending server readback'))]);
 assert.equal(timers.size,1);
 assert.equal(f.store.row.content.jobs[0].status,'Ready for Application');
 assert.equal(f.ctx.workflowReady(f.current()),false);
 for(const timer of timers)timer();
 await request;
 assert.match(f.alerts.pop(),/confirmation|hold/i);
 finish();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.current().status,'Awaiting Alex QA');
 assert.equal(f.ctx.workflowReady(f.current()),false);
});

test('a stale approval timestamp cannot confirm identical handoff, revision and PDF hashes',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 await f.action('handoff');
 const id=f.current().id;
 f.store.recordAssessment(id,f.element('pack-review-note').value);
 await f.action('release');
 assert.equal(f.ctx.workflowReady(f.current()),true);
 f.store.staleApproval=true;
 await f.ctx.currentPackFiles(id);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 const reload=dashboard([],f.store);
 assert.equal(await reload.ctx.cloudSynchronize(),true);
 await reload.ctx.currentPackFiles(id);
 assert.equal(reload.ctx.workflowReady(reload.run('data.jobs[0]')),false);
});

async function assessedFixture(){
 const f=await packFixture();
 f.select('cv.pdf');f.select('letter.pdf');
 await f.action('handoff');
 f.store.recordAssessment(f.current().id,f.element('pack-review-note').value);
 return f;
}

test('review evidence and handoff alone cannot release a pack when Craig declines confirmation',async()=>{
 const f=await assessedFixture();
 const before=structuredClone(f.store.row);
 let prompt;
 f.ctx.confirm=message=>{prompt=message;return false;};
 await f.action('release');
 assert.match(prompt,/Craig, confirm release.*Alex’s independent assessment/);
 assert.deepEqual(f.store.row,before);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 assert.equal(f.current().packReviewLog.at(-1).decision,'prepared');
});

test('a mismatched Alex review reference is refused before the server stores a release',async()=>{
 const f=await assessedFixture();
 const before=structuredClone(f.store.row.content);
 f.element('pack-review-note').value='Another record';
 await f.action('release');
 assert.match(f.alerts.pop(),/server did not confirm/);
 assert.deepEqual(f.store.row.content,before);
 assert.equal(f.ctx.workflowReady(f.current()),false);
});

test('a generic workspace update cannot replay a prepared pack as released, even with matching review evidence',async()=>{
 const f=await assessedFixture(),job=f.current(),payload=structuredClone(f.store.row);
 const proposed=payload.content.jobs[0],recordedAt='2030-01-01T12:01:00.000Z';
 proposed.status='Ready for Application';
 proposed.preparationDeliveredAt=proposed.editedAt=recordedAt;
 proposed.packReviewLog.push({...proposed.packReviewLog[0],decision:'pass',recordedAt,
  reviewNote:f.element('pack-review-note').value,termsKey:f.ctx.packTermsKey(job),passedChecks:f.ctx.requiredPackChecks(job)});
 const {error}=await f.store.from('ae_workspace').update(payload).eq('user_id','fixture-owner').eq('updated_at',payload.updated_at).maybeSingle();
 assert.match(error.message,/owner release/);
 assert.equal(f.store.row.content.jobs[0].status,'Awaiting Alex QA');
 assert.equal((await f.store.rpc('ae_confirm_pack',{p_job:job.id})).data,null);
});

for(const [stage,field,bad] of [
 ['ae_release_pack','release_by',null],
 ['ae_release_pack','review_reference','wrong-reference'],
 ['ae_confirm_pack','release_by','another-account'],
 ['ae_confirm_pack','review_reference',null],
 ['ae_confirm_pack','revision','another-revision'],
 ['ae_confirm_pack','manifest','a'.repeat(64)]
]){
 test('no local pass on incorrect '+field+' from '+stage,async()=>{
  const f=await assessedFixture();
  f.store.corruptProof=(name,proof)=>{if(name===stage)proof[field]=bad;};
  await f.action('release');
  assert.match(f.alerts.pop(),/server.*confirm/);
  assert.equal(f.current().status,'Awaiting Alex QA');
  assert.equal(f.current().packReviewLog.at(-1).decision,'prepared');
  assert.equal(f.ctx.workflowReady(f.current()),false);
 });
}

test('one preparation approval accepts undisclosed commercial details without marking them confirmed',async()=>{
 const {store,ui}=approvalFixture();
 const role=store.row.content.jobs[0];
 Object.assign(role,{employment:'Full-time; permanent terms not disclosed',pattern:'Unknown',location:'UK',
  vacancyChecks:['Working days undisclosed','Form availability uncertain','Describe a sale.']});
 Object.assign(role.initialVerification,{employment:'not disclosed',workingPattern:'not disclosed',liveApplication:false});
 const prior=structuredClone(role);
 const open=await openSavedRole(ui);
 assert.match(ui.ctx.commercialNotice(open),/Authorising preparation accepts/);
 await ui.ctx.approvePreparationFromForm(open,{});
 assert.deepEqual(ui.confirmations,[]);
 const job=store.row.content.jobs[0];
 assert.equal(ui.ctx.releaseBlockers(job).length,0);
 assert.deepEqual(job.vacancyChecks,prior.vacancyChecks);
 assert.deepEqual(job.initialVerification,prior.initialVerification);
 for(const k of ['salaryMin','salaryVerified','pattern','location','employment'])assert.equal(job[k],prior[k]);
 const notes=ui.ctx.commercialNotice(job);
 for(const value of ['salary','Working arrangements','permanent contract','availability','Working days undisclosed','Commercial approval recorded'])assert.ok(notes.includes(value),value);
 assert.doesNotMatch(notes,/Describe a sale|resolve|reconfirm|must confirm/i);
 assert.equal(ui.ctx.workflowReady(job),false);
 const fresh=dashboard([],store);await fresh.ctx.cloudSynchronize();
 const current=fresh.run('data.jobs[0]');
 assert.equal(fresh.ctx.releaseBlockers(current).length,0);
 assert.equal(fresh.ctx.commercialNotice(current),notes);
});

test('open terms survive independent review and explicit authenticated release without changing the evidence',async()=>{
 const f=await packFixture();
 const reference='Independent record 123';
 const original=f.store.row.content.jobs[0];
 Object.assign(original,{salaryVerified:false,salaryMin:null,pattern:'Unknown',employment:'Unknown',
  vacancyChecks:['Application not independently verified','Unknown office days']});
 Object.assign(original.initialVerification,{salary:'not disclosed',employment:'not disclosed',workingPattern:'not disclosed',liveApplication:false});
 await f.ctx.cloudSynchronize();
 const saved=structuredClone(f.current());
 f.select('cv.pdf');f.select('letter.pdf');
 f.element('pack-review-note').value='Review reference: '+reference;
 await f.action('handoff');
 const controls=f.ctx.packStageControls(f.current(),f.store.files);
 assert.ok(controls.includes('rows="2">'+reference+'</textarea>'));
 assert.match(controls,/data-pack-action="release"[^>]*>Confirm release as Craig/);
 assert.doesNotMatch(controls,/data-pack-action="release"[^>]*disabled/);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 f.element('pack-review-note').value=reference;
 await f.action('release');
 assert.match(f.alerts.pop(),/server did not confirm release/);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 assert.equal(f.current().status,'Awaiting Alex QA');
 await f.action('return');
 assert.match(f.alerts.pop(),/Describe the changes/);
 f.store.recordAssessment(f.current().id,reference);
 await f.action('release');
 assert.equal(f.ctx.workflowReady(f.current()),true);
 assert.equal(f.current().preparationRequestedAt,saved.preparationRequestedAt);
 assert.deepEqual(structuredClone(f.current().initialVerification),saved.initialVerification);
 assert.equal(f.ctx.commercialNotice(f.current()),f.ctx.commercialNotice(saved));
 assert.match(f.ctx.commercialNotice(f.current()),/Unknown office days/);
 const fresh=dashboard([],f.store);
 await fresh.ctx.cloudSynchronize();await fresh.ctx.currentPackFiles(saved.id);
 const current=fresh.run('data.jobs[0]');
 assert.equal(fresh.ctx.workflowReady(current),true);
 assert.equal(fresh.ctx.commercialNotice(current),f.ctx.commercialNotice(saved));
 current.initialVerification.locationEligible=false;
 assert.equal(fresh.ctx.workflowReady(current),false);
});

test('only the matching prepared event offers its single-line reference as a hint',()=>{
 const {ctx}=dashboard([],privateStore());
 for(const [decision,reviewNote] of [['return','Review reference: stale'],['pass','Review reference: old'],['prepared','Study memo'],['prepared','Review reference: x\nnotes'],['prepared','Review reference:   ']]){
  assert.equal(ctx.handoffReference({decision,reviewNote}),'');
 }
 assert.equal(ctx.handoffReference({decision:'prepared',reviewNote:'Review reference: Approval 123'}),'Approval 123');
});

test('confirmed adverse terms, closure, duplicates and missing source or approval still prevent release',()=>{
 const {ctx}=dashboard([],privateStore());
 const role={...vacancy('tested','Fixture employer',88),status:'Awaiting Alex QA',preparationRequestedAt:'2026-01-02T12:00:00Z'};
 const blockers=(delta={},research={},history=[])=>{
  const job={...role,...delta,initialVerification:{...role.initialVerification,...research}};
  return ctx.releaseBlockers(job,{jobs:[job],history});
 };
 for(const delta of [{salaryMin:44999},{pattern:'Hybrid',location:'London, UK',salaryMin:59999},
  {employment:'FTC'},{employment:'Contract'},{employment:'Temporary'},{applicationClosed:true},{applicationAvailable:false},
  {location:'Toronto, Ontario, Canada'},{pattern:'Office',location:'Manchester, UK',salaryMin:70000},
  {patternDetail:'Mandatory office attendance'},{patternDetail:'Office attendance required'},{patternDetail:'Two days in office'},
  {preparationRequestedAt:'invalid'},{recruitmentRoute:'Agency'},{url:'https://example.invalid/jobs/search'},{isApplied:true},{isRejected:true},{archived:true}]){
  assert.ok(blockers(delta).length,JSON.stringify(delta));
 }
 for(const delta of [{patternDetail:'Optional office attendance'},{patternDetail:'No mandatory office attendance'},
  {location:'Unknown',salaryVerified:false,salaryMin:20000},{employment:'Contract type: not disclosed'},
  {pattern:'Hybrid',location:'UK',salaryMin:60000},{pattern:'Hybrid',location:'London or Manchester, UK',salaryMin:60000}]){
  assert.equal(blockers(delta).length,0,JSON.stringify(delta));
 }
 for(const v of [{liveApplication:false,applicationRouteStatus:'Closed'},{locationEligible:false},{individualContributor:false},{historyChecked:false},{sourceUrl:''},{jobDescription:''}]){
  assert.ok(blockers({},v).length,JSON.stringify(v));
 }
 assert.ok(blockers({},{},[{id:'another',url:role.url,sourceJobId:role.id,status:'Applied'}]).length);
 assert.ok(blockers({},{},[{id:'earlier',company:role.company,role:'Another role',status:'Applied'}]).length);
});

test('G5.1 for all fresh work. Existing reviews and releases keep their G4.1 policy until returned',()=>{
 const {ctx}=dashboard([],privateStore());
 const old='G4.1 / PDF-first / Carlito 1.104 / v1', gold='G5.1 / CV PDF / Carlito 1.104 / v3';
 const v=vacancy('master','Testing',90);
 v.status='Approved for preparation';
 assert.equal(JSON.parse(ctx.packRequestKey(v))[0],gold);
 assert.equal(ctx.requiredPackChecks(v)[0],'G5.1 source and recipe');
 v.status='Awaiting Alex QA';
 v.packReviewLog=[{decision:'prepared',policy:old}];
 assert.equal(ctx.requiredPackChecks(v)[0],'G4.1 source and recipe');
 assert.equal(JSON.parse(ctx.packRequestKey(v))[0],old);
 v.status='Ready for Application';
 v.packReviewLog.push({decision:'pass',policy:old});
 assert.equal(ctx.packPolicyFor(v),old);
 v.status='Approved for preparation';
 assert.equal(ctx.packPolicyFor(v),gold);
 v.status='Awaiting Alex QA';
 v.packReviewLog.push({decision:'prepared',policy:gold});
 assert.equal(ctx.requiredPackChecks(v)[0],'G5.1 source and recipe');
 assert.equal(JSON.parse(ctx.packRequestKey(v))[0],gold);
});

test('CV only, cover exception, change of scope, earlier G5 and separate Word request', async()=>{
 const {ctx}=dashboard([],privateStore()), j=vacancy('x','Example',90);
 const slots=()=>Array.from(ctx.packFormats(j),f=>f.slot);
 assert.deepEqual(slots(),['cv.pdf']);
 assert.match(ctx.packRequirementsLabel(j),/CV PDF only/);
 const key=ctx.packRequestKey(j);
 j.cover_letter_requirement='Employer requires a letter on form A';
 assert.deepEqual(slots(),['cv.pdf','letter.pdf']);
 const pair=ctx.packRequestKey(j);
 assert.notEqual(pair,key);
 j.cover_letter_requirement='A different instruction';
 assert.notEqual(pair,ctx.packRequestKey(j));
 delete j.cover_letter_requirement;
 assert.equal(key,ctx.packRequestKey(j));
 j.word_requirements={'cv.docx':'Employer instruction'};
 assert.deepEqual(slots(),['cv.pdf','cv.docx']);
 assert.match(ctx.requiredPackChecks(j).at(-1),/Word files/);
 j.word_requirements={'letter.docx':'Employer instruction'};
 assert.deepEqual(slots(),['cv.pdf','letter.pdf','letter.docx']);
 j.word_requirements={};
 j.status='Awaiting Alex QA';
 j.packReviewLog=[{decision:'prepared',policy:'G5 / PDF-first / Carlito 1.104 / v1'}];
 assert.deepEqual(slots(),['cv.pdf','letter.pdf']);
 j.status='Approved for preparation';
 assert.deepEqual(slots(),['cv.pdf']);
 j.cover_letter_requirement={};assert.deepEqual(slots(),[]);
});
test('mandatory letter cannot be skipped, extra files cannot become part of a CV approval',async()=>{
 const f=await packFixture();
 f.select('cv.pdf');
 await f.action('handoff');
 assert.equal(f.current().status,'Approved for preparation');
 assert.match(f.alerts.pop(),/employer-required/);
 f.select('letter.pdf');
 const j={...f.current()};delete j.cover_letter_requirement;
 const ids=f.store.files.map(x=>x.id);
 assert.equal(f.ctx.packFilesPresent(j,ids,f.store.files),false);
 assert.equal(f.ctx.packFilesPresent(j,ids.slice(0,1),f.store.files),true);
 assert.equal(f.ctx.packFilesPresent(j,ids.slice(1),f.store.files),false);
});

test('Only superseded, unreleased review files disappear when the G5 CV replaces them',()=>{
 const {ctx}=dashboard([],privateStore());
 const j=vacancy('x','Example',90);
 const old={decision:'prepared',fileIds:['old','letter'],policy:'G4.1 / PDF-first / Carlito 1.104 / v1'};
 const current={decision:'prepared',fileIds:['new'],policy:'G5 / CV PDF / Carlito 1.104 / v2'};
 const docs=['old','letter','new','other'].map((id,i)=>({id,doc_type:['CV','Cover letter','CV','Job description'][i],job_id:'job:x'}));
 const seen=()=>Array.from(ctx.applicationFiles([j],docs),f=>f.id);
 j.packReviewLog=[old];
 assert.deepEqual(seen(),['old','letter','new','other']);
 j.packReviewLog.push(current);
 assert.deepEqual(seen(),['new','other']);
 assert.ok(ctx.reviewedFile([j],'old'));
 assert.equal(ctx.workflowReady(j),false);
 j.packReviewLog.push({...current,decision:'pass'});
 assert.deepEqual(seen(),['new','other']);
 j.packReviewLog.splice(1,0,{...old,decision:'pass'});
 assert.deepEqual(seen(),['old','letter','new','other']);
 assert.equal(docs.length,4);
});

test('G5.1 respects existing reviews, binds new source checks and hides earlier unreleased files',()=>{
 const {ctx}=dashboard([],privateStore()),j=vacancy('job1','Example',90);
 const old='G5 / CV PDF / Carlito 1.104 / v2',gold='G5.1 / CV PDF / Carlito 1.104 / v3';
 j.status='Awaiting Alex QA';
 j.packReviewLog=[{policy:old,decision:'prepared',fileIds:['previous']}];
 assert.equal(ctx.packPolicyFor(j),old);
 assert.equal(ctx.requiredPackChecks(j)[0],'G5 source and recipe');
 j.status='Approved for preparation';
 assert.equal(ctx.packPolicyFor(j),gold);
 j.status='Awaiting Alex QA';
 j.packReviewLog.push({policy:gold,decision:'prepared',fileIds:['current']});
 assert.equal(ctx.requiredPackChecks(j)[0],'G5.1 source and recipe');
 assert.deepEqual(Array.from(ctx.applicationFiles([j],['previous','current'].map(id=>({id,job_id:'job:job1',doc_type:'CV'}))),f=>f.id),['current']);
 assert.equal(ctx.workflowReady(j),false);
 const page=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.match(page,/Keep both original Commercial Approach paragraphs verbatim under Core Skills/);
 assert.match(page,/Match and order Core Skills to the full advert/);
 assert.doesNotMatch(page,/Commercial Approach example on page two/);
});

async function agencyFixture(){
 const store=privateStore(),id='agency-fixture';
 const job={...vacancy(id,'Fixture agency',89),status:'Approved for preparation',preparationRequestedAt:'2029-01-01T00:00:00Z',recruitmentRoute:'Agency'};
 job.initialVerification.recruitmentRoute='Agency';
 store.row.content.jobs=[job];
 const ui=dashboard([],store),{run,ctx,element}=ui;
 const current=()=>run('data.jobs[0]');
 await ctx.cloudSynchronize();
 element('pack-tailoring-ref').value='Fixture revision A';
 element('pack-review-note').value='Review reference: Fixture QA';
 element('pack-file-0').value=addFile(store,id,'cv.pdf');
 await ctx.recordPackAction({dataset:{packAction:'handoff',packJob:id}});
 assert.equal(current().status,'Awaiting Alex QA');
 const h=structuredClone(current().packReviewLog.at(-1));
 store.recordAssessment(id,'Fixture QA');
 store.consents=0;
 store.rpc=async(name,p)=>{
  assert.equal(name,'ae_review_agency_cv');
  if(store.outOfScope||p.p_job!==id||p.p_revision!==h.tailoringRef||p.p_cv!==h.files['cv.pdf'])return {data:null};
  if(p.p_action!=='inspect'){
   assert.equal(p.p_action,'authorise_agency_only_acknowledge_duplicate_risk');
   assert.equal(p.p_expected_at,store.row.updated_at);
   store.consents++;
   store.authorised='2030-01-01T12:01:00Z';
  }else if(store.authorised&&store.loseReadback)return {error:{message:'No receipt'}};
  const proof={scope:'agency_only',owner_id:'fixture-owner',job_id:id,revision:h.tailoringRef,reference:'Fixture QA',
   cv:h.files['cv.pdf'],handoff:h,authorised_at:store.authorised||null,warning_acknowledged:!!store.authorised};
  store.changeProof?.(proof);
  return {data:structuredClone(proof)};
 };
 const inspect=async()=>{run('forgetReleases()');await ctx.readAgencyReview(current(),store.files)};
 const authorise=()=>ctx.recordAgencyReview({dataset:{agencyReview:id}});
 const controls=()=>ctx.packStageControls(current(),store.files);
 await inspect();
 return {...ui,store,current,authorise,inspect,controls};
}
test('Agency review requires a separate warning, persists on recheck and never releases or submits',async()=>{
 const f=await agencyFixture(),before=structuredClone(f.store.row);
 assert.match(f.controls(),/Authorise agency review only/);
 assert.match(f.controls(),/Duplicate warning/);
 assert.doesNotMatch(f.controls(),/data-pack-action="release"/);
 const yes=f.ctx.confirm;
 f.ctx.confirm=msg=>{assert.match(msg,/Duplicate risk/);return false};
 await f.authorise();assert.equal(f.store.consents,0);
 f.ctx.confirm=yes;
 await f.authorise();
 assert.deepEqual(f.alerts,[]);
 assert.equal(f.store.consents,1);
 assert.match(f.controls(),/Decision saved/);
 await f.inspect();
 assert.match(f.ctx.displayPackStatus(f.current()),/Authorised for agency review only/);
 await f.authorise();assert.equal(f.store.consents,1);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 assert.match(f.ctx.releaseBlockers(f.current()).join(' '),/end employer/);
 assert.deepEqual(f.store.row,before);
 f.run('syncUnavailable()');
 assert.equal(f.ctx.agencyState(f.current()),null);
});
test('Agency review fails closed for another role, a changed document, duplicates or a stale receipt',async()=>{
 const f=await agencyFixture();
 f.store.outOfScope=true;await f.inspect();await f.authorise();
 assert.doesNotMatch(f.controls(),/data-agency-review/);
 f.store.outOfScope=false;
 for(const key of ['scope','owner_id','job_id','revision','reference','cv','handoff','warning_acknowledged']){
  f.store.changeProof=p=>{p[key]='bad'};
  await f.inspect();assert.equal(f.ctx.agencyState(f.current()),null,key);await f.authorise();
 }
 delete f.store.changeProof;
 await f.inspect();
 f.run("data.history.push({sourceJobId:data.jobs[0].id,url:data.jobs[0].url,status:'Applied'})");
 assert.equal(f.ctx.agencyState(f.current()),null);await f.authorise();
 f.run('data.history=[]');await f.inspect();
 f.store.bytes.set(f.store.files[0].id,Buffer.from('%PDF-1.7\nchanged\n%%EOF\n'));
 await f.authorise();
 assert.equal(f.store.consents,0);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 assert.equal(f.ctx.agencyState(f.current()),null);
});
test('A failed agency readback never displays a saved decision or an application release',async()=>{
 const f=await agencyFixture();
 f.store.loseReadback=true;await f.authorise();
 assert.equal(f.store.consents,1);
 assert.equal(f.ctx.agencyState(f.current()),null);
 assert.equal(f.alerts.length,1);
 assert.equal(f.ctx.workflowReady(f.current()),false);
 assert.equal(f.current().status,'Awaiting Alex QA');
});

test('CV filenames keep company branding and remove internal notes without changing the reviewed file',()=>{
 const {ctx,run}=dashboard([],privateStore());
 const f={id:'current',job_id:'job:one',doc_type:'CV',company:'Example.io (client undisclosed)',original_name:'Fixture - G5.1 CV.pdf'};
 const initial=structuredClone(f);
 run("data.jobs=[{id:'one',packReviewLog:[{decision:'pass',fileIds:['current']}]}]");
 assert.equal(ctx.documentFilename(f),'Craig Wickham - Example.io.pdf');
 assert.equal(ctx.cvPdfName('  A&B: North / West  '),'Craig Wickham - A&B North West.pdf');
 assert.equal(ctx.cvPdfName('  Company (UK)  '),'Craig Wickham - Company (UK).pdf');
 assert.equal(ctx.cvPdfName('ALPHA Ltd.'),'Craig Wickham - ALPHA Ltd.pdf');
 assert.equal(ctx.cvPdfName(''), '');
 for(const change of [{id:'old'},{doc_type:'Cover letter'},{original_name:'Interview.docx'},{job_id:'history:one'},{company:''}]){
  const other={...f,...change};assert.equal(ctx.documentFilename(other),other.original_name);
 }
 assert.deepEqual(f,initial);
});

test('Embedded and storage-backed CV downloads use the same name and preserve the PDF bytes',async()=>{
 const store=privateStore(),{ctx,run}=dashboard([],store);
 const f={id:'doc',job_id:'job:one',company:'Example Partners (client undisclosed)',doc_type:'CV',original_name:'Old file.pdf',file_size:14000,mime_type:'application/pdf',storage_path:'private/doc.pdf'};
 const bytes=Buffer.from('%PDF-1.7\nexample\n%%EOF\n'),expected='Craig Wickham - Example Partners.pdf';
 let saved,asAttachment;
 ctx.file=f;run('documentRecords=[file]');
 ctx.document.body={appendChild(){}};
 ctx.document.createElement=()=>({click(){saved=this},remove(){}});
 store.from=()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:{content_base64:bytes.toString('base64')}}}});
 await ctx.downloadDocument(f.id);
 assert.equal(saved.download,expected);
 assert.deepEqual(Buffer.from(await require('node:buffer').resolveObjectURL(saved.href).arrayBuffer()),bytes);
 URL.revokeObjectURL(saved.href);
 saved=null;
 store.from=()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:null}}});
 store.storage={from:()=>({async createSignedUrl(path,ttl,options){asAttachment=options.download;return {data:{signedUrl:'https://example.invalid/test'}}}})};
 await ctx.downloadDocument(f.id);
 assert.equal(asAttachment,expected);assert.equal(saved.download,expected);
 assert.equal(f.original_name,'Old file.pdf');
});

test('Verified agency reviews leave QA but stay restricted until the duplicate warning is accepted, including on reload',async()=>{
 const f=await agencyFixture(),j=()=>f.current(),{ctx,element}=f;
 const refresh=()=>{ctx.drawWorkflow();return ['approvedStageList','agencyReadyList','readyStageList','workflowHome'].map(x=>element(x).innerHTML)};
 assert.equal(ctx.workflowApproved(j()),false);
 assert.equal(ctx.workflowAgencyReady(j()),false);
 assert.equal(ctx.workflowReady(j()),false);
 const [pendingQA,limited,employers]=refresh();
 assert.doesNotMatch(pendingQA,/Fixture agency/);
 assert.doesNotMatch(employers,/Fixture agency/);
 assert.match(limited,/Fixture agency/);
 assert.match(limited,/Duplicate warning/);
 assert.match(limited,/data-agency-review=/);
 assert.doesNotMatch(limited,/data-agency-applied|data-doc-download|data-workflow-applied/);
 assert.equal(element('agencyReadyList').hidden,false);
 await ctx.recordWorkflowApplication(j().id,'agency');
 assert.equal(f.store.row.content.history.length,0);
 assert.equal(f.store.consents,0);
 await f.authorise();
 for(const repeat of [false,true]){
  if(repeat)await f.inspect();
  const [qa,agency,ready,home]=refresh();
  assert.equal(ctx.workflowApproved(j()),false);
  assert.equal(ctx.workflowAgencyReady(j()),true);
  assert.equal(ctx.workflowReady(j()),false);
  assert.doesNotMatch(qa,/Fixture agency/);
  assert.equal(element('agencyReadyList').hidden,false);
  assert.match(agency,/Fixture agency/);
  assert.match(agency,/Duplicate warning/);
  assert.ok(agency.includes('data-doc-download="'+f.store.files[0].id+'"'));
  assert.doesNotMatch(agency,/data-workflow-applied|Record submitted/);
  assert.doesNotMatch(ready,/Fixture agency/);
  assert.match(home,/1 for agency review only/);
  assert.match(home,/data-goto="approved"[^]*?class="count">0</);
  assert.match(home,/data-goto="ready"[^]*?class="count">0</);
  assert.match(ctx.preparationButtonState(j()).label,/Authorised for agency review only/);
 }
 await ctx.recordWorkflowApplication(j().id);
 assert.equal(f.store.consents,1);
 assert.equal(f.store.row.content.history.length,0);
 assert.equal(f.store.row.content.jobs[0].status,'Awaiting Alex QA');
 assert.equal(ctx.workflowReady(j()),false);
 f.store.loseReadback=true;await f.inspect();
 const [qa,agency,ready]=refresh();
 assert.match(qa,/Fixture agency/);
 assert.equal(agency,'');
 assert.equal(element('agencyReadyList').hidden,true);
 assert.doesNotMatch(ready,/Fixture agency/);
});

for(const route of ['agency','employer']){
 test('Record '+route+' application once, stay on Ready and restore history on reload',async()=>{
  const agency=route==='agency';
  const f=agency?await agencyFixture():await assessedFixture();
  if(agency)await f.authorise();else await f.action('release');
  const {ctx,store,run,element}=f,id=f.current().id;
  run("activeView='ready';activeEdit=data.jobs[0].id;modalType='job';navigate=()=>{throw Error('Unexpected navigation')};drawWorkflow();renderJobPack()");
  const button=agency?'data-agency-applied':'data-workflow-applied';
  assert.ok(element(agency?'agencyReadyList':'readyStageList').innerHTML.includes(button));
  assert.ok(element('jobApplicationPack').innerHTML.includes(button));
  const handoff=structuredClone(f.current().packReviewLog);
  const original=structuredClone(store.row.content);
  const yes=ctx.confirm;
  ctx.confirm=()=>false;await ctx.recordWorkflowApplication(id,route);
  assert.deepEqual(store.row.content,original);
  ctx.confirm=yes;
  const confirmations=f.confirmations.length;
  await Promise.all([ctx.recordWorkflowApplication(id,route),ctx.recordWorkflowApplication(id,route)]);
  assert.deepEqual(f.alerts,[]);
  assert.equal(f.confirmations.length,confirmations+1);
  assert.equal(run('activeView'),'ready');
  assert.equal(run('pageTrail.length'),0);
  assert.equal(element('submissionFeedback').hidden,false);
  assert.match(element('submissionFeedback').textContent,/Saved in application history/);
  assert.equal(store.row.content.history.length,1);
  const [h]=store.row.content.history,j=f.current();
  assert.equal(h.status,'Applied');
  assert.equal(h.sourceJobId,id);
  assert.equal(j.isApplied,true);
  assert.equal(j.status,'Applied');
  assert.equal(h.dateApplied,'2030-01-01');
  assert.equal(h.followUp,'2030-01-08');
  assert.equal(h.reminders.length,1);
  assert.deepEqual(structuredClone(j.packReviewLog),handoff);
  if(agency){
   assert.match(f.confirmations.at(-1),/agency application only/);
   assert.equal(h.recruitmentRoute,'Agency');
   assert.equal(h.applicationScope,'agency');
   assert.equal(j.applicationScope,'agency');
   assert.equal(j.hiringEmployer,undefined);
   assert.equal(j.packReviewLog.at(-1).decision,'prepared');
   assert.equal(store.consents,1);
   ctx.drawHistory();assert.match(element('historyRows').innerHTML,/Applied to agency/);
  }else assert.equal(j.applicationScope,undefined);
  ctx.drawWorkflow();
  assert.doesNotMatch(element('agencyReadyList').innerHTML,/data-agency-applied/);
  assert.doesNotMatch(element('readyStageList').innerHTML,/data-workflow-applied/);
  const reloaded=dashboard([],store);assert.equal(await reloaded.ctx.cloudSynchronize(),true);
  assert.equal(reloaded.run('data.history.filter(inApplicationHistory).length'),1);
  assert.equal(reloaded.run('data.jobs.filter(workflowApproved).length'),0);
  assert.equal(reloaded.run('data.jobs.filter(workflowAgencyReady).length'),0);
  await reloaded.ctx.recordWorkflowApplication(id,route);
  assert.equal(store.row.content.history.length,1);
 });
}
test('Agency recording rechecks the authorised PDF and refuses expired, missing or changed evidence',async()=>{
 const f=await agencyFixture(),id=f.current().id;
 f.run("activeView='ready'");
 await f.ctx.recordWorkflowApplication(id,'agency');
 assert.equal(f.store.row.content.history.length,0);
 await f.authorise();
 f.store.loseReadback=true;
 await f.ctx.recordWorkflowApplication(id,'agency');
 assert.equal(f.store.row.content.history.length,0);
 f.store.loseReadback=false;
 await f.inspect();
 f.store.bytes.get(f.store.files[0].id)[1]^=1;
 await f.ctx.recordWorkflowApplication(id,'agency');
 assert.equal(f.store.row.content.history.length,0);
 assert.equal(f.store.row.content.jobs[0].status,'Awaiting Alex QA');
});
test('A simultaneous update blocks a stale submission and preserves the competing edit',async()=>{
 const f=await agencyFixture();await f.authorise();
 f.run("activeView='ready'");
 f.ctx.confirm=()=>{
  f.store.row.content.jobs[0].status='Withdrawn';
  f.store.row.updated_at='2030-01-02T00:00:00Z';
  return true;
 };
 await f.ctx.recordWorkflowApplication(f.current().id,'agency');
 assert.equal(f.store.row.content.history.length,0);
 assert.equal(f.store.row.content.jobs[0].status,'Withdrawn');
 assert.equal(f.element('submissionFeedback').hidden,true);
});

async function reviewedQueueFixture(){
 const f=await packFixture(),ref='Verified QA reference';
 f.select('cv.pdf');f.select('letter.pdf');
 f.element('pack-review-note').value='Review reference: '+ref;
 await f.action('handoff');
 const j=f.store.row.content.jobs[0],h=structuredClone(j.packReviewLog.at(-1));
 f.store.recordAssessment(j.id,ref);
 const recordedAt='2030-01-01T12:01:00.000Z';
 j.preparationDeliveredAt=j.editedAt=recordedAt;
 j.status='Ready for Application';
 const decision={...h,decision:'pass',reviewNote:ref,recordedAt,
   termsKey:f.ctx.packTermsKey(j),passedChecks:structuredClone(f.ctx.requiredPackChecks(j))};
 j.packReviewLog.push(decision);
 const proof={approved:true,owner_id:'fixture-owner',job_id:j.id,approval:j.preparationRequestedAt,
    revision:h.tailoringRef,manifest:'b'.repeat(64),review_reference:ref,release_by:null,
    release_basis:'independent_qa',decision,handoff:h};
 f.store.rpc=async(name,p)=>{
  assert.equal(name,'ae_confirm_pack');
  assert.equal(p.p_job,j.id);
  return {data:structuredClone(proof)};
 };
 const ui=dashboard([],f.store);
 await ui.ctx.cloudSynchronize();
 await ui.ctx.currentPackFiles(j.id);
 return {...ui,store:f.store,job:()=>ui.run('data.jobs[0]'),proof};
}

test('Verified G5.1 QA moves direct applications without an owner release or an application',async()=>{
 const {ctx,store,job,proof,element,confirmations}=await reviewedQueueFixture();
 assert.equal(ctx.workflowReady(job()),true);
 assert.equal(ctx.workflowApproved(job()),false);
 assert.equal(ctx.matchesReleaseProof(proof,'fixture-owner',job(),proof.handoff,proof.decision),false);
 assert.equal(confirmations.length,0);
 assert.equal(store.row.content.history.length,0);
 ctx.drawWorkflow();
 assert.doesNotMatch(element('approvedStageList').innerHTML,/Synthetic pack employer/);
 assert.match(element('readyStageList').innerHTML,/Synthetic pack employer/);
 assert.match(element('readyStageList').innerHTML,/data-workflow-applied/);
 const detail=ctx.packStageControls(job(),store.files);
 assert.match(detail,/Alex QA passed/);
 assert.doesNotMatch(detail,/Release confirmed by Craig|Confirm release as Craig/);
});

test('Independent QA requires an exact private receipt and file readback on every refresh',async()=>{
 const {ctx,proof,job,store}=await reviewedQueueFixture();
 const check=()=>ctx.checkReleasedBytes(job(),store.files);
 for(const [key,bad] of [['release_basis','unknown'],['release_by','fixture-owner'],['job_id','wrong'],
  ['owner_id','wrong'],['review_reference','wrong'],['manifest','missing'],['approval','different'],['decision',{}],['handoff',{}]]){
   const good=proof[key];proof[key]=bad;
   assert.equal(await check(),false,key);
   assert.equal(ctx.workflowReady(job()),false,key);
   proof[key]=good;
 }
 assert.equal(await check(),true);
 job().initialVerification.recruitmentRoute='Agency';
 assert.equal(await check(),false);
 job().initialVerification.recruitmentRoute='Direct employer';
 assert.equal(await check(),true);
 store.bytes.set(store.files[0].id,Buffer.from('wrong bytes'));
 assert.equal(await check(),false);
 assert.equal(ctx.workflowReady(job()),false);
 assert.equal(store.row.content.history.length,0);
});

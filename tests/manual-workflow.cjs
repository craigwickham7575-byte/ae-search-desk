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
 const store = {row:{content:{jobs:[],history:[]},updated_at:'2026-01-01T00:00:00Z'},files:[]};
 store.from = table => {
  let update;
  const filters = {};
  const query = {
   select(){return this;},
   eq(key,value){filters[key]=value; return this;},
   update(value){assert.equal(table,'ae_workspace'); update=value; return this;},
   async maybeSingle(){
    assert.equal(table,'ae_workspace');
    assert.equal(filters.user_id,'fixture-owner');
    if(!update) return {data:structuredClone(store.row)};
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

function dashboard(feed,store) {
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const script=html.split('<script>')[1].split('</script>')[0];
 const boundary=script.lastIndexOf("load();$('archiveSearch')");
 assert.ok(boundary>0,'found dashboard startup boundary');
 const elements=new Map(), alerts=[];
 function element(id) {
  if(!elements.has(id))elements.set(id,{
   value:'',dataset:{},addEventListener(){},classList:{contains:()=>true,remove(){}}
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
  setInterval(){},clearTimeout,setTimeout,structuredClone,URL,location:{protocol:'https:'},
  fetch:async()=>({ok:true,json:async()=>({jobs:structuredClone(feed),generatedAt:'2026-01-02'})}),
  alert:message=>alerts.push(message),confirm:()=>true,store
 });
 const run=code=>vm.runInContext(code,ctx);
 run(script.slice(0,boundary));
 // The DOM shell is simulated. All vacancy transitions, file checks and private sync run as shipped.
 run(`data={jobs:[],history:[]}; cloudUser={id:'fixture-owner'}; cloudClient=store; cloudEnabled=true;
      draw=()=>{}; openJob=id=>{activeEdit=id;}; refreshPackViews=()=>{};`);
 return {ctx,run,element,alerts};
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

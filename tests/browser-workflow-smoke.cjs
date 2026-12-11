'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

// All browser traffic is intercepted. This test has no credentials or dependency on live vacancy data.
const origin = 'https://desk.example.test';
const html = readFileSync('index.html', 'utf8');
const history = [{ id: 'history-one', company: 'Archived test employer', role: 'Sample role', status: 'Rejected', dateApplied: '2026-11-15', archived: true }];
const evidence = [{ id: 'example-one', question: 'Which synthetic example illustrates this skill?', answer: 'A preserved example.', answeredAt: '2026-12-01T09:00:00Z' }, { id:'example-two', question:'An unanswered example?' }];
const stamp = new Date().toISOString();
function job(id, extra = {}) {
 const url = 'https://jobs.example.test/vacancies/' + id;
 return { id, company: 'Test employer ' + id, role: 'Account Executive', location: 'London, UK', pattern: 'Hybrid', patternDetail: 'Two days per week in London', employment: 'Permanent', fitScore: 91, status: 'Reviewing', shortlisted: false, url, salaryVerified: true, salaryMin: 60000, salaryMax: 70000, recruitmentRoute:'Direct employer', industry:'Technology', dateChecked:stamp.slice(0,10), datePosted:stamp.slice(0,10), strengths:['Full-cycle consultative selling'], gaps:[], vacancyChecks:[], evidenceQuestions:evidence,
 initialVerification:{checkedAt:stamp,sourceUrl:url,jobDescription:'Full-cycle UK Account Executive selling a subscription service.',fitRationale:'Permanent UK individual contributor with full-cycle duties.',liveApplication:true,individualContributor:true,fitAssessed:true,historyChecked:true,employment:'confirmed',workingPattern:'confirmed',salary:'confirmed',recruitmentRoute:'Direct employer'}, ...extra };
}
const sample=job('verified');
const pending=job('unknown',{salaryVerified:false,salaryMin:null,fitScore:85});
pending.initialVerification.salary='not disclosed';
const expired=job('closed',{applicationClosed:true});
const under=job('under-floor',{salaryMin:59999});
const unsuitable=job('temporary',{employment:'Fixed term'});
const duplicate={...sample,id:'duplicate',company:sample.company};
const feed={generatedAt:stamp,jobs:[sample,pending,expired,under,unsuitable,duplicate],warnings:[]};
const documents=['CV','Cover letter'].flatMap((doc_type,i)=>['docx','pdf'].map((ext,k)=>({
 id:'12340000-0000-4000-a000-00000000000'+(2*i+k),user_id:'fixture-user',job_id:'job:verified',doc_type,
 original_name:doc_type+'.'+ext,storage_path:'fixture/'+i+'/'+k,file_size:5820,created_at:stamp,
 mime_type:ext==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
})));
const fakeAdapter = function () {
 const key='fixture:workspace', user={id:'fixture-user',email:'fixture@example.test'};
 return { auth:{ getSession:async()=>({data:{session:{user}}}),onAuthStateChange(){} },
  from(table){
   let op='read',payload,conditions={};
   const run=()=>{
    if(table==='ae_documents'){
     if(op!=='read')throw Error('Unexpected document mutation');
     const docs=JSON.parse(localStorage.getItem('fixture:documents')||'[]');
     return {data:docs.filter(d=>Object.entries(conditions).every(([k,v])=>d[k]===v)),error:null};
    }
    if(table!=='ae_workspace')throw Error('Unexpected table');
    let row=JSON.parse(localStorage.getItem(key)||'null');
    if(op==='read')return {data:row,error:null};
    if(op==='insert'&&row)return {data:null,error:{code:'23505'}};
    if(op==='update'&&(!row||!Object.entries(conditions).every(([k,v])=>row[k]===v)))return {data:null,error:null};
    row={...row,...payload}; localStorage.setItem(key,JSON.stringify(row));return {data:{updated_at:row.updated_at},error:null};
   };
   const q={select(){return q},eq(k,v){conditions[k]=v;return q},order(){return q},limit(){return q},range(){return q},
    update(v){op='update';payload=v;return q},insert(v){op='insert';payload=v;return q},
    async maybeSingle(){return run()},then(ok,bad){return Promise.resolve().then(run).then(ok,bad)}};
   return q;
  }
 };
};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage();page.setDefaultTimeout(9500);
 const unexpected=[], alerts=[], errors=[];
 page.on('dialog',async d=>{if(d.type()==='alert')alerts.push(d.message());await d.accept()});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin===origin&&u.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
  if(u.origin===origin&&u.pathname==='/data/jobs-feed.json')return route.fulfill({json:feed});
  if(u.hostname==='esm.sh'&&u.pathname==='/@supabase/supabase-js@2.57.0')return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createClient = '+fakeAdapter.toString()+';'});
  if(u.pathname==='/favicon.ico')return route.fulfill({status:204});
  unexpected.push(u.origin+u.pathname);return route.abort();
 });
 await page.addInitScript(({history})=>{
  if(!localStorage.getItem('fixture:initialized')){
   localStorage.setItem('ae-searchdesk-cloud-enabled-v1','yes');
   localStorage.setItem('fixture:workspace',JSON.stringify({user_id:'fixture-user',updated_at:'2026-10-01T09:00:00Z',content:{history,jobs:[]}}));
   localStorage.setItem('fixture:initialized','yes');
  }
 },{history});
 const open=(selector)=>page.locator(selector).click();
 const wait=fn=>page.waitForFunction(fn);
 const check=(name)=>console.log('PASS '+name);
 try{
  await page.goto(origin);await wait(()=>!cloudStarting&&cloudEnabled&&data.history.length===1);
  // Use the feed action bound to the dashboard's Load new leads button.
  await page.locator('#syncFeedBtn').dispatchEvent('click');
  await wait(()=>data.jobs.some(j=>j.id==='verified'));
  await open('#workflowHome [data-goto="shortlist"]');
  const shortlist=page.locator('#shortList');
  for(const id of ['verified','unknown'])assert.equal(await shortlist.locator('[data-open="'+id+'"]').count(),1);
  for(const id of ['closed','under-floor','temporary','duplicate'])assert.equal(await shortlist.locator('[data-open="'+id+'"]').count(),0);
  assert.equal(await page.evaluate(()=>data.jobs.find(j=>j.id==='verified').shortlisted),false);
  check('Discovery; visible verified and terms-pending roles despite false flags; closed, under-floor, temporary and duplicate excluded');
  await open('#shortList [data-open="verified"]');
  assert.equal(await page.locator('#editForm [name^="careerEvidence"]').count(),0);
  const replaced=await page.evaluate(async()=>{const old=data.jobs.find(j=>j.id==='verified');await cloudSynchronize();return old!==data.jobs.find(j=>j.id==='verified')});assert.equal(replaced,true);
  await open('#sendPreparation');await wait(()=>JSON.parse(localStorage.getItem('fixture:workspace')).content.jobs.find(j=>j.id==='verified')?.status==='Approved for preparation');
  assert.deepEqual(await page.evaluate(()=>data.jobs.find(j=>j.id==='verified').evidenceQuestions),evidence);
  assert.deepEqual(await page.evaluate(()=>data.history),history);
  check('Drawer survives record replacement; real approval syncs without career answers; Q&A and history preserved');
  await page.reload();await wait(()=>!cloudStarting&&cloudEnabled&&data.jobs.some(j=>j.id==='verified'&&j.status==='Approved for preparation'));
  await open('#workflowHome [data-goto="approved"]');await open('#approvedStageList [data-open="verified"]');
  assert.equal(await page.locator('[data-pack-action="handoff"]').isDisabled(),true);
  await page.evaluate(async docs=>{localStorage.setItem('fixture:documents',JSON.stringify(docs));await loadDocuments()},documents);
  assert.equal(await page.evaluate(()=>workflowReady(data.jobs.find(j=>j.id==='verified'))),false);
  await open('[data-pack-action="handoff"]');await wait(()=>document.querySelector('#pack-review-note'));
  await page.locator('#pack-review-note').fill('Synthetic QA review: four files and verified role terms checked.');
  await open('[data-pack-action="release"]');await wait(()=>workflowReady(data.jobs.find(j=>j.id==='verified'))&&document.querySelector('#jobApplicationPack')?.textContent.includes('Released by Alex'));
  check('Four files alone do not release; Sophie handoff; recorded Alex QA pass; Ready');
  await page.reload();await wait(()=>!cloudStarting&&workflowReady(data.jobs.find(j=>j.id==='verified')));
  await open('#workflowHome [data-goto="ready"]');
  assert.equal(await page.locator('#readyStageList [data-open="verified"]').count(),1);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture:documents'))),documents);
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture:workspace')).content);
  assert.deepEqual(stored.history,history);
  const released=stored.jobs.find(j=>j.id==='verified');
  assert.deepEqual(released.evidenceQuestions,evidence);assert.equal(released.packReviewLog.length,2);assert.deepEqual(released.packReviewLog.map(x=>x.decision),['prepared','pass']);
  assert.equal(released.isApplied===true,false);
  await page.evaluate(async()=>{const docs=JSON.parse(localStorage.getItem('fixture:documents'));localStorage.setItem('fixture:documents',JSON.stringify(docs.slice(1)));await loadDocuments()});
  assert.equal(await page.locator('#readyStageList [data-open="verified"]').count(),0);
  assert.equal(await page.evaluate(()=>releaseBlockers(data.jobs.find(j=>j.id==='unknown')).length>0),true);
  assert.deepEqual(errors,[]);assert.deepEqual(alerts,[]);assert.deepEqual(unexpected,[]);
  check('Ready survives reload; lost reviewed file removes Ready; unresolved salary still blocks release; no submission, document writes, external browser requests or JS errors');
 }catch(err){console.error('Diagnostics:',await page.evaluate(()=>({stage:document.body.dataset.workflowView,pack:document.querySelector('#jobApplicationPack')?.innerText.slice(-1500),banner:document.querySelector('#feedBanner')?.innerText,cloud:document.getElementById('cloudStatus')?.innerText})),{alerts,errors,unexpected});throw err}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

// All browser traffic is intercepted. This test has no credentials or dependency on live vacancy data.
const origin = 'https://desk.example.test';
const html = readFileSync('index.html', 'utf8');
const evidence = [];
const stamp = new Date().toISOString();
function job(id, extra = {}) {
 const url = 'https://jobs.example.test/vacancies/' + id;
 return { id, company: 'Test employer ' + id, role: 'Account Executive', location: 'London, UK', pattern: 'Hybrid', patternDetail: 'Two days per week in London', employment: 'Permanent', fitScore: 91, status: 'Reviewing', shortlisted: false, url, salaryVerified: true, salaryMin: 60000, salaryMax: 70000, recruitmentRoute:'Direct employer', industry:'Technology', dateChecked:stamp.slice(0,10), datePosted:stamp.slice(0,10), strengths:['Full-cycle consultative selling'], gaps:[], vacancyChecks:[], evidenceQuestions:evidence,
 initialVerification:{checkedAt:stamp,sourceUrl:url,jobDescription:'Full-cycle UK Account Executive selling a subscription service.',fitRationale:'Permanent UK individual contributor with full-cycle duties.',liveApplication:true,individualContributor:true,fitAssessed:true,historyChecked:true,employment:'confirmed',workingPattern:'confirmed',salary:'confirmed',recruitmentRoute:'Direct employer'}, ...extra };
}
const ranked=Array.from({length:9},(_,i)=>job('rank-'+(i+1),{fitScore:99-i}));
const jobsById=['job-edit','history-edit','legacy','keep'].map(id=>job(id,{company:'Synthetic '+id,role:'Enterprise Account Executive',status:id==='legacy'?'Rejected':'Applied',isApplied:true,isRejected:id==='legacy',dateApplied:'2026-12-02',notes:'Vacancy note '+id}));
const historical=jobsById.map(j=>({id:'h-'+j.id,sourceJobId:j.id,company:j.company,role:j.role,url:j.url,status:'Applied',dateApplied:j.dateApplied,followUp:'2026-12-14',notes:'Original application '+j.id,contact:'Example recruiter',responseSummary:'Synthetic correspondence '+j.id,contactEvidence:'Synthetic contact note '+j.id,followUpPlan:{channel:'Email',body:'Historical draft'}}));
const existing={id:'previous',company:'Previously rejected company',role:'AE',status:'Rejected',dateApplied:'2026-11-10',notes:'Previous application',archived:true};
const extraCandidates=[
 ['interview','Interview scheduled'],['reply','Recruiter replied'],['reported','Reported applied'],
 ['withdrawn','Withdrawn'],['closed','Closed'],['hired','Hired'],['excluded','Do not show'],['archived-applied','Applied'],
 ['unconfirmed','Prepared, unconfirmed'],['unknown','Researching']
].map(([id,status])=>({id:'other-'+id,company:'Fixture '+id,role:'Commercial Executive',status,
 ...(id==='archived-applied'?{archived:true}:{}),...(['unconfirmed','unknown'].includes(id)?{}:{dateApplied:'2026-12-01'}),
 notes:'Fixture note '+id,responseSummary:'Fixture correspondence '+id}));
const history=[...historical,existing,...extraCandidates];
const documents=jobsById.map((j,i)=>({id:'12340000-0000-4000-a000-00000000000'+i,user_id:'fixture-user',job_id:'job:'+j.id,doc_type:'CV',original_name:j.id+'-original-cv.pdf',storage_path:'fixture/'+j.id+'.pdf',file_size:42515,created_at:stamp,mime_type:'application/pdf'}));
documents.push({...documents[0],id:'f4a714aa-8947-41c0-9047-a63ff4b8468e',job_id:'history:h-job-edit',original_name:'original-history-letter.pdf',doc_type:'Cover letter',storage_path:'fixture/history-letter.pdf'});
const feed={generatedAt:stamp,jobs:[...ranked].reverse().concat([job('fixed',{fitScore:100,employment:'Fixed term'}),{...ranked[0],id:'duplicate'}]),warnings:[]};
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
 const unexpected=[], alerts=[], errors=[], dialogues=[];
 page.on('dialog',async d=>{dialogues.push({type:d.type(),message:d.message()});if(d.type()==='alert')alerts.push(d.message());await d.accept()});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin===origin&&u.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
  if(u.origin===origin&&u.pathname==='/data/jobs-feed.json')return route.fulfill({json:feed});
  if(u.hostname==='esm.sh'&&u.pathname==='/@supabase/supabase-js@2.57.0')return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createClient = '+fakeAdapter.toString()+';'});
  if(u.pathname==='/favicon.ico')return route.fulfill({status:204});
  unexpected.push(u.origin+u.pathname);return route.abort();
 });
 await page.addInitScript(({history,jobsById,documents})=>{
  if(!localStorage.getItem('fixture:initialized')){
   localStorage.setItem('ae-searchdesk-cloud-enabled-v1','yes');
   localStorage.setItem('fixture:workspace',JSON.stringify({user_id:'fixture-user',updated_at:'2026-12-02T09:00:00Z',content:{history,jobs:jobsById}}));
   localStorage.setItem('fixture:documents',JSON.stringify(documents));
   localStorage.setItem('fixture:initialized','yes');
  }
 },{history,jobsById,documents});
 const open=s=>page.locator(s).click();
 const check=name=>console.log('PASS '+name);
 const wait=(fn,arg)=>page.waitForFunction(fn,arg);
 const shortlist=page.locator('#shortList');
 const cards=()=>shortlist.locator('button[data-open]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.open));
 const expected=first=>Array.from({length:5},(_,i)=>'rank-'+(i+first));
 const verifyFive=async first=>{assert.deepEqual(await cards(),expected(first));assert.equal(await shortlist.locator('button[data-open]').count(),5)};
 const home=()=>page.locator('.workflow-tools [data-goto="overview"]').click();
 const go=async view=>{if(await page.locator('body').getAttribute('data-workflow-view')!=='overview')await home();await open('#workflowHome [data-goto="'+view+'"]')};
 const sync=async()=>assert.equal(await page.evaluate(()=>cloudSynchronize()),true);
 const boot=async()=>{await page.goto(origin);await wait(()=>!cloudStarting&&cloudEnabled&&data.history.some(h=>h.id==='h-keep'))};
 const ids=async(selector,attr='data-history')=>page.locator(selector+' ['+attr+']').evaluateAll((nodes,key)=>nodes.map(n=>n.getAttribute(key)).sort(),attr);
 const activeIds=['h-history-edit','h-job-edit','h-keep','other-interview','other-reply','other-reported'].sort();
 const closedIds=['h-legacy','previous','other-withdrawn','other-closed','other-hired','other-excluded','other-archived-applied'].sort();
 const otherIds=['other-unconfirmed','other-unknown'].sort();
 const active=async expected=>{
  await go('history');await page.locator('#historySearch').fill('');
  assert.deepEqual(await ids('#historyRows'),[...expected].sort());
  assert.equal(Number((await page.locator('#historyCount').innerText()).match(/[0-9]+/)[0]),expected.length);
  assert.equal(await page.locator('#workflowHome [data-goto="history"] .count').textContent(),String(expected.length));
 };
 const closed=async expected=>{
  await go('history');await open('#view-history [data-goto="archive"]');await page.locator('#archiveSearch').fill('');
  assert.deepEqual(await ids('#archivedHistoryRows'),[...expected].sort());
  assert.equal(Number((await page.locator('#archivedHistoryCount').innerText()).match(/[0-9]+/)[0]),expected.length);
  assert.deepEqual(await ids('#otherHistoryRows'),otherIds);
 };
 const rejectRow=async id=>{await page.locator('#archiveSearch').fill('Synthetic '+id);const row=page.locator('#archivedHistoryRows .workflow-archive-card').filter({hasText:'Synthetic '+id});assert.equal(await row.count(),1);assert.match(await row.innerText(),/Rejected/i);return row};

 const verifyStored=async()=>{const row=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture:workspace')).content);
  assert.equal(row.history.length,history.length);
  for(const id of ['job-edit','history-edit']){
   const j=row.jobs.find(x=>x.id===id),h=row.history.find(x=>x.sourceJobId===id);
   assert.equal(j.status,'Rejected');assert.equal(h.status,'Rejected');assert.equal(h.dateApplied,'2026-12-02');
   assert.equal(h.contact,'Example recruiter');assert.equal(h.responseSummary,'Synthetic correspondence '+id);assert.equal(h.contactEvidence,'Synthetic contact note '+id);assert.equal(h.notes,'Original application '+id);assert.equal(j.notes,'Vacancy note '+id);assert.deepEqual(j.evidenceQuestions,evidence);
  }
  assert.deepEqual(row.history.find(h=>h.id==='h-keep'),historical.find(h=>h.id==='h-keep'));
  assert.deepEqual(row.history.find(h=>h.id==='previous'),existing);
  for(const extra of extraCandidates)assert.deepEqual(row.history.find(h=>h.id===extra.id),extra);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture:documents'))),documents);
 };
 try{
  await boot(); await page.locator('#syncFeedBtn').dispatchEvent('click');await wait(()=>data.jobs.some(j=>j.id==='rank-9'));
  await go('opportunities'); assert.equal(await page.locator('#jobList [data-open="rank-9"]').isVisible(),true); await go('shortlist'); await verifyFive(1); assert.equal(await page.locator('#shortCount').innerText(),'5 of 5');check('Nine eligible roles yield five sorted visible shortlist entries');
  await open('#shortList [data-open="rank-1"]');await open('#sendPreparation');await wait(()=>document.querySelector('#preparationFeedback')?.textContent.includes('Approval saved'));await verifyFive(2);
  await open('#shortList [data-dismiss-vacancy="rank-2"]');await wait(()=>data.jobs.find(j=>j.id==='rank-2').status==='No-go');await verifyFive(3);
  await open('#shortList [data-open="rank-3"]');await page.locator('#f-status').selectOption('Unavailable');await open('#editForm [type="submit"]');
  await wait(()=>data.jobs.find(j=>j.id==='rank-3').status==='Unavailable');await verifyFive(4);await sync();
  await boot();await go('shortlist');await verifyFive(4);
  assert.equal(await page.evaluate(()=>data.jobs.find(j=>j.id==='rank-1').status),'Approved for preparation');
  check('Approval, dismissal and unavailability each promote the next original rank; five-slot shortlist persists through refresh');
  await active(activeIds);
  await page.locator('#historySearch').fill('legacy');assert.deepEqual(await ids('#historyRows'),[]);
  assert.equal(await page.locator('#workflowHome [data-goto="history"] .count').textContent(),'6');
  await closed(closedIds);
  const outcomeFilter=page.locator('#archiveHistoryFilter');
  await outcomeFilter.selectOption('withdrawn');assert.deepEqual(await ids('#archivedHistoryRows'),['other-withdrawn']);
  await outcomeFilter.selectOption('archived');assert.ok((await ids('#archivedHistoryRows')).includes('other-archived-applied'));
  await outcomeFilter.selectOption('rejected');assert.ok((await ids('#archivedHistoryRows')).includes('h-legacy'));
  assert.equal((await ids('#archivedHistoryRows')).includes('other-withdrawn'),false);
  await outcomeFilter.selectOption('any');await rejectRow('legacy');
  check('Six active applications on the History tile and page; seven closed or archived records and two unconfirmed/unknown records separately accessible');
  await active(activeIds);
  await page.locator('#historySearch').fill('history-edit');await open('#historyRows [data-history="h-history-edit"]');
  await page.locator('#histForm [name="status"]').selectOption('Rejected');await open('#histForm [type="submit"]');
  await active(activeIds.filter(id=>id!=='h-history-edit'));
  // Applied jobs are outside the review queue. Use its normal job drawer entry point by ID.
  await page.evaluate(()=>openJob('job-edit'));await page.locator('#f-status').selectOption('Rejected');await open('#editForm [type="submit"]');
  const remaining=activeIds.filter(id=>id!=='h-job-edit'&&id!=='h-history-edit');
  const allClosed=closedIds.concat(['h-job-edit','h-history-edit']);
  await active(remaining);await closed(allClosed);await sync();await verifyStored();
  check('Rejection in either editor moves the application from active to closed once, preserving its record and metadata');
  await boot();await active(remaining);await closed(allClosed);
  for(const id of ['job-edit','history-edit','legacy'])await rejectRow(id);
  const jobRow=await rejectRow('job-edit');
  await jobRow.locator('[data-history]').click();
  assert.equal(await page.locator('#histForm [name="responseSummary"]').inputValue(),'Synthetic correspondence job-edit');
  assert.equal(await page.locator('#histForm [name="contactEvidence"]').inputValue(),'Synthetic contact note job-edit');
  assert.equal(await page.locator('#histForm [name="notes"]').inputValue(),'Original application job-edit');
  await open('#cancelEdit');
  await jobRow.locator('[data-open-docs-history]').click();
  await wait(()=>document.getElementById('docList')?.innerText.includes('job-edit-original-cv.pdf')||document.getElementById('jobApplicationPack')?.innerText.includes('job-edit-original-cv.pdf'));
  await wait(()=>document.getElementById('docList')?.innerText.includes('original-history-letter.pdf')||document.getElementById('jobApplicationPack')?.innerText.includes('original-history-letter.pdf'));
  if(await page.locator('#detailBack').evaluate(x=>x.classList.contains('show')))await open('#closeDrawer');
  await go('followups');
  const followups=await page.evaluate(()=>followUpItems().map(h=>h.id));
  assert.ok(followups.includes('h-keep'));
  for(const id of allClosed.concat(otherIds))assert.equal(followups.includes(id),false);
  assert.doesNotMatch(await page.locator('#followList').innerText(),/Synthetic (job-edit|history-edit|legacy)|Previously rejected company/);
  await verifyStored();assert.deepEqual(errors,[]);assert.deepEqual(alerts,[]);assert.deepEqual(unexpected,[]);
  check('Reload retains correct active counts; closed archive retrieves original correspondence and both file namespaces; active follow-ups continue and closed records have none');
 }catch(err){console.error('Diagnostics',await page.evaluate(()=>({stage:document.body.dataset.workflowView,short:document.querySelector('#shortList')?.innerText?.slice(0,190),hist:document.querySelector('#historyRows')?.innerText?.slice(0,350),drawer:document.querySelector('#drawerTitle')?.innerText,banner:document.querySelector('#preparationFeedback')?.innerText})),{errors,alerts,unexpected});throw err}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

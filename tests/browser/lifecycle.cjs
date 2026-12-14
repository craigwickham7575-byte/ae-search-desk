'use strict';
// Offline only. Supply NODE_PATH or AE_LIFE_RUNTIME for Playwright and CHROME_BIN if
// needed. AE_LIFE_HTML selects a local dashboard, AE_LIFE_OUTPUT the evidence directory.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const runtime=process.env.AE_LIFE_RUNTIME||process.cwd();
const {chromium}=require(require.resolve('playwright-core',{paths:[__dirname,runtime]}));
const html=fs.readFileSync(path.resolve(process.env.AE_LIFE_HTML||path.join(__dirname,'../../index.html')));
const out=path.resolve(process.env.AE_LIFE_OUTPUT||require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'ae-lifecycle-')));
const origin='https://lifecycle.example.test/',key='ae-searchdesk-v1';
const headless=process.env.CHROME_BIN||chromium.executablePath();
const a='sample-renewal',b='sample-early',h='sample-closed';
const rec=(id,company,status='Applied',extra={})=>({id,company,role:'Account Executive',recruitmentRoute:'Direct employer',
 status,dateApplied:'2026-11-24',contact:'Riley Example',contactEmail:'riley@example.invalid',
 contactEvidence:'Synthetic fixture only',notes:'Prior application correspondence retained',...extra});
const closed=rec(h,'Sample Meridian','Rejected',{sourceJobId:'sample-job',responseSummary:'Original outcome retained for test',cancelledFollowUp:'2026-12-01'});
const workspace={
 jobs:[{id:closed.sourceJobId,company:closed.company,role:closed.role,status:'Rejected',isRejected:true,isApplied:false,
  dateApplied:closed.dateApplied,url:'https://jobs.example.test/positions/ae-test',preparationRequestedAt:'2026-11-20T12:00:00.000Z'}],
 history:[rec(a,'Sample Orchard'),rec(b,'Sample River'),closed,rec('withdrawn','Sample Glen','Withdrawn'),rec('archived','Sample Cedar','Applied',{archived:true})]
};
const report={scope:'Isolated browser with synthetic local storage, no account or live service',html_sha256:crypto.createHash('sha256').update(html).digest('hex'),status:'running',checks:[],screenshots:[],refreshes:0,blocked:[],errors:[],prompts:[],clipboard_writes:0};
fs.mkdirSync(out,{recursive:true});
const write=()=>fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify(report,null,2)+'\n');
let step='launch',page;
const progress=label=>{step=label};
const mark=label=>{assert.deepEqual(report.blocked,[]);assert.deepEqual(report.errors,[]);report.checks.push(label);write();console.log('PASS',label)};
const shot=async name=>{
 const file=name+'.png';await page.screenshot({path:path.join(out,file),animations:'disabled',fullPage:false});
 report.screenshots.push(file);
};
const loc=selector=>page.locator(selector);
const click=selector=>loc(selector).click();
const visible=selector=>loc(selector).waitFor({state:'visible'});
const fill=async fields=>{for(const [field,value] of Object.entries(fields))await loc('#f-'+field).fill(value)};
const choose=(field,value)=>loc('#f-'+field).selectOption(value);
const close=async()=>{if(await loc('#detailBack.show').count())await click('#closeDrawer')};
const submit=async form=>{await click(form+' [type="submit"]');await loc('#detailBack.show').waitFor({state:'hidden'})};
const go=async view=>{
 await close();
 if(await loc('body').getAttribute('data-workflow-view')!=='overview')await click('.workflow-tools [data-goto="overview"]');
 if(view==="interviews")await click('#workflowHome [data-goto="history"]');
 await click((view==='interviews'?'.workflow-tools':'#workflowHome')+' [data-goto="'+view+'"]');
 await visible('#view-'+view+'.active');
};
const store=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
const history=async id=>(await store()).history.find(r=>r.id===id);
const refresh=async(view,date)=>{
 if(date)await page.clock.setFixedTime(new Date(date));
 await page.reload();report.refreshes++;
 await visible('#workflowHome');await page.waitForFunction(()=>!cloudStarting);
 assert.equal(await page.evaluate(()=>!!cloudUser||!!cloudEnabled),false);
 await go(view);
};
const stageFields={
 feedback:'Private feedback marker',questions:'Private questions marker',objections:'Private objections marker',
 discussion:'expansion into the public sector',evidence:'I mapped the buying process in our sample exercise.',
 nextSteps:'The next stage is a product discussion.'
};
const book=async(stage,date,time,format='Google Meet')=>{
 await visible('#histForm');
 await choose('interviewStage',stage);await choose('interviewFormat',format);
 await fill({interviewDate:date,interviewTime:time,interviewDuration:'45',interviewPerson:'Riley Example',interviewEmail:'riley@example.invalid'});
 await submit('#histForm');
 const record=await history(h);
 assert.equal(record.interviewStage,stage);assert.equal(record.interviewDate,date);assert.equal(record.interviewTime,time);
 return record;
};
const stageAction=action=>click('#interviewList [data-'+action+'-interview="'+h+'"]:visible');
const reviewSelector=(owner,task)=>'#followList [data-review-draft="'+task+'"][data-draft-history="'+owner+'"]';
const completeSelector=(owner,task)=>'#followList [data-life-complete="'+task+'"][data-life-history="'+owner+'"]';
const openDraft=async(owner,task)=>{
 await click(reviewSelector(owner,task));await visible('#draftEditor');
};
const currentCopy=()=>page.evaluate(()=>window.__fixtureCopies.slice(-1)[0]);
const copy=async text=>{
 assert.ok(await loc('#copyLifeDraft').isEnabled());
 const n=await page.evaluate(()=>window.__fixtureCopies.length);
 await click('#copyLifeDraft');await page.waitForFunction(n=>window.__fixtureCopies.length>n,n);
 assert.equal(await currentCopy(),text);report.clipboard_writes++;
};
async function main(){
 const browser=await chromium.launch({headless:true,...(fs.existsSync(headless)?{executablePath:headless}:{}),args:['--disable-background-networking','--disable-component-update','--disable-dev-shm-usage','--disable-default-apps','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
 report.chromium=browser.version();
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block',timezoneId:'Europe/London',locale:'en-GB',viewport:{width:1440,height:1050},
   storageState:{cookies:[],origins:[{origin:new URL(origin).origin,localStorage:[{name:key,value:JSON.stringify(workspace)}]}]}});
  await ctx.route('**/*',route=>{
   const req=route.request(),url=req.url();
   if(req.method()==='GET'&&url===origin)return route.fulfill({contentType:'text/html',body:html});
   if(url===origin+'favicon.ico')return route.fulfill({status:204});
   if(url==='https://esm.sh/@supabase/supabase-js@2.57.0'&&req.method()==='GET')
    return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createClient=()=>{throw Error("Offline fixture")}'});
   report.blocked.push(req.method()+' '+new URL(url).origin);return route.abort();
  });
  page=await ctx.newPage();page.setDefaultTimeout(5500);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('popup',async p=>{report.blocked.push('window');await p.close()});
  page.on('dialog',async d=>{
   report.prompts.push({type:d.type(),text:d.message()});
   if(d.type()==='prompt')await d.accept('Synthetic follow-up confirmed by recruiter');
   else await d.accept();
  });
  await page.exposeFunction('__reportOutbound',name=>{report.blocked.push(name)});
  await page.addInitScript(()=>{
   window.__fixtureCopies=[];
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.__fixtureCopies.push(text)}}});
   Object.defineProperty(navigator,'sendBeacon',{value:()=>{window.__reportOutbound('beacon');return false}});
   window.open=()=>{window.__reportOutbound('window.open');return null};
   document.addEventListener('click',e=>{if(e.target.closest('a[href]')){e.preventDefault();window.__reportOutbound('outbound link')}},true);
  });
  await page.clock.setFixedTime(new Date('2026-12-14T16:00:00Z'));
  await page.goto(origin);await page.waitForFunction(()=>!cloudStarting);await visible('#workflowHome');
  assert.equal(await page.evaluate(()=>!!cloudUser||!!cloudEnabled),false);
  progress('application reminder dates');
  await go('followups');
  const tasks=owner=>page.evaluate(owner=>lifeTasks(data.history.find(x=>x.id===owner)),owner);
  const task=async(owner,date,kind)=>{
   const all=await tasks(owner);
   const t=all.find(t=>t.due===date&&(!kind||t.kind===kind));
   assert.ok(t,'Expected '+(kind||'reminder')+' due '+date+', got '+JSON.stringify(all.map(t=>[t.kind,t.due])));
   await visible(completeSelector(owner,t.id));
   const card=loc(completeSelector(owner,t.id)).locator('xpath=ancestor::article[1]');
   const dateText=new Date(date+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
   assert.ok((await card.innerText()).includes(dateText),'Missing visible due date '+dateText);
   return t;
  };
  const noTask=async owner=>assert.equal(await loc('#followList [data-life-complete][data-life-history="'+owner+'"]').count(),0);
  const finish=async(owner,t,sentDate)=>{
   await click(completeSelector(owner,t.id));await visible('#lifeCompleteForm');
   await fill({sentDate});await submit('#lifeCompleteForm');
   assert.equal(await loc(completeSelector(owner,t.id)).count(),0);
   const rec=await history(owner);
   assert.ok(rec.lifecycleLog.some(e=>e.finished&&e.taskId===t.id&&e.sentDate===sentDate&&e.type==='Completed'),'Sent date missing from activity log');
  };
  const dismiss=async(owner,t)=>{
   await click('#followList [data-life-dismiss="'+t.id+'"][data-life-history="'+owner+'"]');
   assert.equal(await loc(completeSelector(owner,t.id)).count(),0);
   assert.ok((await history(owner)).lifecycleLog.some(e=>e.taskId===t.id&&e.type==='Dismissed'&&e.finished&&!e.sentDate));
  };
  const first=await task(a,'2026-12-01','application');
  const early=await task(b,'2026-12-01','application');
  for(const id of [h,'archived','withdrawn'])await noTask(id);
  await shot('01-submitted-applications');
  mark('First reminders fall seven calendar days after submission. Closed outcomes stay out of Follow-ups.');
  progress('late and early actual sent dates');
  await finish(a,first,'2026-12-06');
  await finish(b,early,'2026-11-29');
  await refresh('followups');
  const delayed=await task(a,'2026-12-13','application'),floor=await task(b,'2026-12-08','application');
  assert.equal(delayed.number,2);assert.equal(floor.number,2);
  await shot('02-actual-sent-dates');
  mark('Late dispatch delays the second reminder. Early dispatch respects the 14-day floor after refresh.');
  progress('manual completion and dismissal');
  await click(completeSelector(a,delayed.id));
  await fill({sentDate:'2026-12-12'});assert.equal(await loc('#f-sentDate').evaluate(e=>e.checkValidity()),false);
  await fill({sentDate:'2026-12-15'});assert.equal(await loc('#f-sentDate').evaluate(e=>e.checkValidity()),false);
  await close();await finish(a,delayed,'2026-12-14');await noTask(a);
  await dismiss(b,floor);await refresh('followups');await noTask(a);await noTask(b);
  mark('Recording an independently sent message or dismissing the final reminder ends each sequence.');
  progress('reopen rejected application');
  await go('archive');
  const reactivation='#archivedHistoryRows [data-reactivate-application="'+h+'"]';
  await visible(reactivation);await shot('03-closed-outcomes');await click(reactivation);
  await visible('#historyRows [data-history="'+h+'"]');await refresh('history');
  assert.equal(await loc('#historyRows [data-history="'+h+'"]').count(),1);
  const active=await history(h),w=await store();
  assert.equal(w.history.length,workspace.history.length);assert.equal(w.jobs.length,1);
  assert.equal(active.status,'Applied');assert.equal(active.dateApplied,closed.dateApplied);
  assert.equal(active.notes,closed.notes);assert.equal(active.responseSummary,closed.responseSummary);
  assert.ok(active.reactivatedAt&&JSON.stringify(active.lifecycleLog).includes('Rejected'));
  assert.equal(w.jobs[0].status,'Applied');assert.equal(w.jobs[0].isRejected,false);
  assert.equal(w.jobs[0].preparationRequestedAt,workspace.jobs[0].preparationRequestedAt);
  assert.equal(await loc(reactivation).count(),0);
  assert.equal(await loc('#shortList [data-open="sample-job"]').count(),0);
  await shot('04-restored-history');
  mark('Explicit reactivation restores one linked application and vacancy while retaining the rejection, original date, notes and preparation approval.');
  progress('record first interview');
  await go('interviews');await loc('#interviewTarget').selectOption(h);await click('#bookInterview');
  const booked=await book('First interview','2026-12-11','13:00');
  assert.equal(booked.interviews.length,1);assert.equal(booked.interviews[0].id,booked.currentInterviewId);
  await refresh('followups');await noTask(h);await go('interviews');await shot('05-first-interview');
  mark('A booked interview replaces application chasers and remains available for completion after refresh.');
  progress('save structured interview completion');
  await stageAction('complete');await visible('#interviewCompleteForm');
  await fill({endDate:'2026-12-11',endTime:'12:30'});
  await click('#interviewCompleteForm [type="submit"]');
  assert.ok(await loc('#interviewCompleteForm').isVisible());assert.equal((await history(h)).interviews[0].completedAt,undefined);
  await fill({endDate:'2026-12-11',endTime:'13:45',...stageFields,decisionDate:'2026-12-17'});
  await shot('06-interview-outcome');await submit('#interviewCompleteForm');
  const done=await history(h),stage1=done.interviews[0];
  assert.equal(done.status,'Interview completed');assert.equal(stage1.id,booked.currentInterviewId);
  assert.equal(new Date(stage1.completedAt).toISOString(),'2026-12-11T13:45:00.000Z');
  assert.equal(stage1.decisionDate,'2026-12-17');
  for(const [name,value] of Object.entries(stageFields))assert.equal(stage1[name],value);
  await refresh('followups');
  const thanks=await task(h,'2026-12-12','thanks'),decision=await task(h,'2026-12-17');
  assert.equal(thanks.dueAt,'2026-12-12T13:45:00.000Z');
  assert.equal(thanks.stageId,stage1.id);assert.equal(decision.stageId,stage1.id);
  await shot('07-thank-you-and-decision');
  mark('Completion stores the real UK end time and debrief, a thank-you and the agreed decision date.');
  progress('email review, draft persistence, approval and copy');
  await openDraft(h,thanks.id);
  assert.equal(await loc('#f-draftChannel').inputValue(),'Email');assert.ok(await loc('#copyLifeDraft').isDisabled());
  const original=await loc('#f-draftBody').inputValue();
  for(const phrase of [stageFields.discussion,stageFields.evidence,stageFields.nextSteps])assert.ok(original.includes(phrase));
  assert.doesNotMatch(original,/Private (?:questions|feedback|objections) marker/);
  const email=original.replace('Best wishes,','Kind regards,');
  assert.notEqual(email,original);await fill({draftBody:email,draftSubject:'Thank you for our conversation'});
  await click('#saveLifeDraft');await refresh('followups');await openDraft(h,thanks.id);
  assert.equal(await loc('#f-draftBody').inputValue(),email);assert.equal(await loc('#f-draftSubject').inputValue(),'Thank you for our conversation');
  assert.ok(await loc('#copyLifeDraft').isDisabled());await shot('08-email-review');
  await click('#approveLifeDraft');await refresh('followups');await openDraft(h,thanks.id);
  await copy(email);await shot('09-approved-email');await fill({draftSubject:'Revised subject'});
  assert.ok(await loc('#copyLifeDraft').isDisabled());
  mark('Email review excludes private debrief fields. Saved edits survive reload and copying requires approval of the exact text.');
  progress('LinkedIn approval and edit invalidation');
  await choose('draftChannel','LinkedIn');assert.ok(await loc('#copyLifeDraft').isDisabled());assert.ok(await loc('#f-draftSubject').isHidden());
  const linkedin=await loc('#f-draftBody').inputValue();assert.notEqual(linkedin,email);
  assert.ok(linkedin.includes(stageFields.discussion));assert.doesNotMatch(linkedin,/Private (?:questions|feedback|objections) marker/);
  await click('#approveLifeDraft');await refresh('followups');await openDraft(h,thanks.id);
  assert.equal(await loc('#f-draftChannel').inputValue(),'LinkedIn');
  await copy(linkedin);await shot('10-approved-linkedin');
  await fill({draftBody:linkedin+'\nAdditional note for review.'});assert.ok(await loc('#copyLifeDraft').isDisabled());
  await click('#saveLifeDraft');await refresh('followups');await openDraft(h,thanks.id);
  assert.ok(await loc('#copyLifeDraft').isDisabled());await close();
  await task(h,'2026-12-12','thanks');
  mark('Channel and content changes invalidate approval. Approved LinkedIn text copies locally and the reminder remains open.');
  progress('actual interview follow-up dates');
  await finish(h,thanks,'2026-12-12');
  await refresh('followups','2026-12-29T12:00:00Z');await task(h,'2026-12-17');
  await finish(h,decision,'2026-12-21');await refresh('followups');
  const last=await task(h,'2026-12-28');assert.equal(last.number,2);await dismiss(h,last);
  await refresh('followups');await noTask(h);
  mark('The final decision reminder uses the actual dispatch date plus seven days and dismissal survives refresh.');
  progress('book a second stage');
  await go('interviews');await loc('#interviewFilter').selectOption('past');await stageAction('new');
  assert.equal(await loc('#f-interviewDate').inputValue(),'');
  const next=await book('Hiring manager interview','2027-01-04','09:30','Microsoft Teams');
  assert.equal(next.interviews.length,2);assert.notEqual(next.currentInterviewId,stage1.id);
  assert.deepEqual(next.interviews.find(s=>s.id===stage1.id),stage1);
  await refresh('interviews','2027-01-04T12:00:00Z');await stageAction('complete');
  await fill({endDate:'2027-01-04',endTime:'10:15',decisionDate:''});await submit('#interviewCompleteForm');
  await refresh('followups');
  const thanks2=await task(h,'2027-01-05','thanks'),decision2=await task(h,'2027-01-11');
  assert.equal(thanks2.stageId,next.currentInterviewId);assert.equal(decision2.stageId,next.currentInterviewId);
  await dismiss(h,thanks2);await refresh('followups');await task(h,'2027-01-11','decision');
  await dismiss(h,decision2);await refresh('followups');await noTask(h);
  await go('interviews');await loc('#interviewFilter').selectOption('past');
  assert.equal(await loc('#interviewList .follow-card').count(),2);
  const two=await history(h);
  assert.equal(two.interviews.length,2);assert.deepEqual(two.interviews.find(s=>s.id===stage1.id),stage1);
  await shot('11-both-interview-stages');
  mark('A second interview preserves the first debrief and has its own thank-you and default seven-day decision date.');
  progress('UK clock change');
  await stageAction('new');await book('Final interview','2027-03-27','09:30');
  await refresh('interviews','2027-03-27T13:00:00Z');await stageAction('complete');
  await fill({endDate:'2027-03-27',endTime:'10:15',decisionDate:''});await submit('#interviewCompleteForm');
  await refresh('followups');
  const spring=await task(h,'2027-03-28','thanks');
  assert.equal(spring.dueAt,'2027-03-28T10:15:00.000Z');
  assert.ok((await loc('#followList').innerText()).includes('11:15 UK'));
  await task(h,'2027-04-03','decision');await shot('12-uk-clock-change');
  mark('Across the UK spring clock change a 24-hour thank-you deadline moves forward one local hour without moving the seven-day calendar follow-up.');
  progress('new application through History and employer response');
  await go('history');await click('#addHistoryBtn');await choose('status','Applied');
  await fill({company:'Sample Brook',role:'Account Executive',dateApplied:'2027-03-22'});
  await submit('#histForm');
  const added=(await store()).history.find(x=>x.company==='Sample Brook');
  assert.ok(added?.id);await refresh('followups');
  await task(added.id,'2027-03-29','application');
  await click('#followList [data-history="'+added.id+'"]');
  await fill({lastResponseAt:'2027-03-26',responseSummary:'Sample response received.'});
  await submit('#histForm');await refresh('followups');
  await noTask(added.id);await task(h,'2027-04-03','decision');
  assert.equal((await history(added.id)).responseSummary,'Sample response received.');
  mark('An application entered through History receives a seven-day reminder and a response retires it without affecting other applications.');
  await page.setViewportSize({width:390,height:844});
  await shot('13-mobile-follow-ups');
  report.mobile_overflow_px=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-window.innerWidth));
  assert.equal(report.mobile_overflow_px,0,'mobile reminder overflow');
  await go('history');await shot('14-mobile-history');
  assert.equal(await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-window.innerWidth)),0,'mobile history overflow');
  progress('network isolation');
  assert.equal(ctx.pages().length,1);assert.equal(report.clipboard_writes,2);
  assert.equal(await page.evaluate(()=>!!cloudUser||!!cloudEnabled),false);
  mark('No outbound message, navigation, sign-in, submission or external request occurred. Clipboard writes were captured in memory.');
  report.status='passed';write();console.log('Saved browser evidence to',out);
 }catch(error){
  report.status='failed';report.step=step;report.reason=String(error.stack||error).slice(0,2500);
  try{await shot('failure')}catch{}
  write();throw error;
 }finally{await browser.close()}
}
main().catch(e=>{console.error('FAIL',step,e.message,report.errors,report.prompts.slice(-2));process.exitCode=1});

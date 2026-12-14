const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = page.split('<script>')[1].split('</script>')[0];
const startup = script.indexOf("load();$('archiveSearch')");
assert.ok(startup > 0);

function vacancy(id, fitScore, company='Employer ' + id) {
 const url = 'https://jobs.example.invalid/' + id;
 return {
  id, company, role:'Account Executive', status:'Reviewing', fitScore,
  url, salaryMin:60000, salaryVerified:true, employment:'Permanent', location:'London, UK', pattern:'Hybrid',
  initialVerification:{sourceUrl:url, checkedAt:'2026-12-14T09:00:00Z', liveApplication:true, jobDescription:'Consultative sales',
   historyChecked:true, fitAssessed:true, fitRationale:'Relevant experience', employment:'confirmed', salary:'confirmed',
   workingPattern:'confirmed', recruitmentRoute:'Direct employer'}
 };
}

function fixture(jobs,history=[]) {
 const elements=new Map();
 function element(id) {
  if(!elements.has(id))elements.set(id,{value:'any',innerHTML:'',textContent:'',addEventListener(){}});
  return elements.get(id);
 }
 const ctx=vm.createContext({document:{getElementById:element,addEventListener(){}},window:{addEventListener(){}},setInterval(){},URL,jobs,history});
 const run=s=>vm.runInContext(s,ctx);
 run(script.slice(0,startup));
 run('data={jobs,history}; cloudEnabled=false; draw=drawShort;');
 element('searchInput').value='';
 return {ctx,run,element,ids:()=>Array.from(ctx.automaticShortlist(),j=>j.id)};
}

test('five displayed and exported, all qualifying roles stay in the opportunity pool',()=>{
 const jobs=Array.from({length:8},(_,i)=>vacancy(String(i),90-i));
 jobs.push(vacancy('same-employer-alt',70,jobs[0].company));
 const {ctx,run,element,ids}=fixture(jobs);
 assert.deepEqual(ids(),['0','1','2','3','4']);
 assert.equal(ctx.shortlistCandidates(jobs).length,8);
 ctx.drawShort();
 assert.equal(element('shortCount').textContent,'5 of 5');
 assert.equal((element('shortList').innerHTML.match(/class="job"/g)||[]).length,5);
 assert.doesNotMatch(element('shortList').innerHTML,/data-open="(?:5|6|7|same-employer-alt)"|<details/);
 ctx.drawJobs();
 assert.match(element('jobList').innerHTML,/data-open="7"/);
 assert.match(element('jobList').innerHTML,/data-open="same-employer-alt"/);
 element('onlyShort').checked=true;
 ctx.drawJobs();
 assert.equal(element('resultsCount').textContent,'5 outstanding vacancies after filters');
 assert.doesNotMatch(element('jobList').innerHTML,/class="job"[^]*class="company">Employer 7/);
 run('jsonDownload=(name,content)=>globalThis.csv=content; exportCsv();');
 const rows=ctx.csv.trim().split('\r\n').slice(1);
 assert.equal(rows.length,9);assert.equal(rows.filter(r=>r.endsWith('"true"')).length,5);
});

test('approval, dismissal and confirmed closure each promote the next eligible vacancy',async()=>{
 const jobs=Array.from({length:9},(_,i)=>vacancy(String(i),99-i));
 const {ctx,ids,element}=fixture(jobs);
 jobs[0].status='Approved for preparation';assert.deepEqual(ids(),['1','2','3','4','5']);
 const before={...jobs[1]};
 await ctx.dismissShortlistedVacancy('1',{disabled:false});
 assert.equal(jobs[1].status,'No-go');
 assert.equal(jobs[1].initialVerification,before.initialVerification);
 assert.deepEqual(ids(),['2','3','4','5','6']);
 jobs[2].status='Unavailable';assert.equal(ctx.visible(jobs[2]),false);
 assert.deepEqual(ids(),['3','4','5','6','7']);
 jobs[3].applicationClosed=true;assert.deepEqual(ids(),['4','5','6','7','8']);
 jobs[4].initialVerification.applicationRouteStatus='Expired';
 assert.equal(ctx.preparationButtonState(jobs[4]).disabled,true);
 assert.deepEqual(ids(),['5','6','7','8']);
 ctx.drawShort();assert.equal(element('shortCount').textContent,'4 of 5');
 await ctx.dismissShortlistedVacancy('0',{disabled:false});
 assert.equal(jobs[0].status,'Approved for preparation');
});

test('grouping, duplicate, terminal, fit and documented route checks still govern membership',()=>{
 const primary=vacancy('primary',80),alternative=vacancy('alternative',82,primary.company);
 const remote=vacancy('linkedin',81);
 remote.url='https://www.linkedin.com/jobs/view/123456/';
 Object.assign(remote.initialVerification,{liveApplication:false,applicationRouteStatus:'LinkedIn listing',applicationRouteNote:'Exact listing inspected; direct form could not be verified.'});
 const expired=vacancy('expired',98);expired.applicationAvailable=false;
 const lower=vacancy('below-floor',99);lower.salaryMin=42000;
 const duplicate=vacancy('dup',96);
 const jobs=[primary,alternative,remote,lower,expired,duplicate,...['Withdrawn','No-go','Paused','Rejected'].map(s=>({...vacancy(s,100),status:s}))];
 const {ctx,ids}=fixture(jobs,[{id:'past',url:duplicate.url,company:duplicate.company,role:duplicate.role,status:'Applied'}]);
 assert.deepEqual(ids(),['alternative','linkedin']);
 assert.equal(ctx.preparationButtonState(duplicate).disabled,true);
 alternative.status='Awaiting Alex QA';assert.deepEqual(ids(),['linkedin']);
 assert.equal(ctx.visible(primary),true,'competing employer alternative stays in the opportunity pool');
});

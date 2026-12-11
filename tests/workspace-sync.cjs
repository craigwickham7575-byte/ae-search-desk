const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = html.split('<script>')[1].split('</script>')[0];
const definitions = app.slice(0, app.lastIndexOf("load();$('archiveSearch')"));
const job = {id:'example', company:'Example Ltd', role:'Account Executive', status:'Reviewing', editedAt:'2026-01-01'};
const question = {id:'discovery', question:'What discovery did you lead?', answer:'An example from the bank.'};
const priorApplication = {id:'old', company:'Other employer', status:'Applied'};

function runtime() {
 const element = {addEventListener() {}};
 const sandbox = vm.createContext({
  document:{getElementById:()=>element,addEventListener() {}},
  window:{addEventListener() {}}, setInterval() {}, clearTimeout, setTimeout, structuredClone, URL
 });
 vm.runInContext(definitions, sandbox);
 vm.runInContext('draw=()=>{};', sandbox);
 return sandbox;
}

function plain(value) {
 return JSON.parse(JSON.stringify(value));
}

test('older dashboard edits retain the complete evidence bank and archived application', () => {
 const ctx = runtime();
 const cloud = {jobs:[{...job,evidenceQuestions:[question]}],history:[priorApplication],preArchiveBackup:{source:'archive'}, researchVersion:3};
 const local = {jobs:[{...job,editedAt:'2026-01-02',evidenceQuestions:[{...question, answer:''}]}],history:[]};
 const joined = ctx.mergedWorkspace(cloud,local);
 assert.deepEqual(plain(joined.jobs[0].evidenceQuestions),[question]);
 assert.deepEqual(plain(joined.history),[priorApplication]);
 assert.deepEqual(plain(joined.preArchiveBackup),cloud.preArchiveBackup);
 assert.equal(joined.researchVersion,3);
});

test('concurrent change to the same vacancy invalidates a stale authorisation', () => {
 const ctx = runtime();
 const cloud = {...job,status:'Withdrawn',editedAt:'2026-01-02'};
 const local = {...job,status:'Approved for preparation',preparationRequestedAt:'2026-01-03',editedAt:'2026-01-03'};
 const merged=ctx.mergeVacancyRecords(cloud,local,job);
 assert.equal(merged.status,'Withdrawn');
 assert.equal(merged.preparationRequestedAt,undefined);
});

test('cloud sync retries a conflicting update and preserves concurrent vacancy intake',async () => {
 const ctx = runtime();
 const imported={id:'intake',company:'Another employer',role:'Commercial AE',status:'New'};
 const initial={jobs:[job],history:[priorApplication]};
 let row={content:structuredClone(initial),updated_at:'2026-01-01T00:00:00Z'};
 let writes=0;
 const client = {from:()=> {
  let update, expected;
  return {
   select(){return this;},
   eq(key,value){if(key==='updated_at')expected=value;return this;},
   update(value){update=value;return this;},
   async maybeSingle(){
    if(!update)return {data:structuredClone(row)};
    assert.equal(expected,row.updated_at);
    if(++writes===1){
     row={content:{...row.content,jobs:[...row.content.jobs,imported]},updated_at:'2026-01-02T00:00:00Z'};
     return {data:null};
    }
    row=structuredClone(update);
    return {data:{updated_at:row.updated_at}};
   }
  };
 }};
 ctx.initial=structuredClone(initial);
 ctx.initial.jobs[0]={...job,notes:'Manual review',editedAt:'2026-01-03'};
 ctx.client=client;
 vm.runInContext("data=initial;cloudClient=client;cloudEnabled=true;cloudUser={id:'owner'};",ctx);
 const pending=vm.runInContext('cloudSynchronize()',ctx);
 assert.equal(pending,vm.runInContext('cloudSynchronize()',ctx));
 assert.equal(await pending,true);
 assert.equal(writes,2);
 assert.deepEqual(row.content.jobs.map(j=>j.id),['example','intake']);
 assert.equal(row.content.jobs[0].notes,'Manual review');
 assert.deepEqual(row.content.history,[priorApplication]);
});

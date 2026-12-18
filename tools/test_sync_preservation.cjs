const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const model = require('../lodge-officers.js');
const source = fs.readFileSync(require('node:path').join(__dirname, '../grand-secretary.js'), 'utf8');
const context = {SaintPatrickOfficers:model, fullName:m=>[m.firstName,m.lastName].filter(Boolean).join(' ')};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('  function mergeStates('), source.indexOf('  async function syncAfterUnlock(')), context);
const member = {id:'online-id',registry:'12001',firstName:'Test',lastName:'Brother',email:'test@example.org',updatedAt:10};
const key = model.keyFor('Example Lodge','Priest');
const remote = {members:[member], settings:{}, formKeys:[], lodgeOfficers:{}};
const local = {members:[{...member,id:'local-id',registry:'12002',phone:'+301234567890',updatedAt:20}],settings:{},lodgeOfficers:{[key]:{lodge:'Example Lodge',role:'Priest',memberId:'local-id',name:'Test Brother',updatedAt:30}}};
const merged=context.mergeStates(remote,local);
assert.equal(merged.members.length,1);
assert.equal(merged.members[0].id,'online-id');
assert.equal(merged.members[0].phone,'+301234567890');
assert.equal(merged.lodgeOfficers[key].memberId,'online-id');
assert.equal(context.mergeStates(remote,{...local,members:[{...local.members[0],email:'other@example.org'}]}).members.length,2);
assert.equal(context.mergeStates(remote,{...local,deleted:['online-id'],members:[]}).members.length,0);
assert.equal(model.resolve(local.lodgeOfficers,[member],'Example Lodge','Priest').memberId,'online-id');
assert.equal(model.resolve(local.lodgeOfficers,[member,{...member,id:'ambiguous'}],'Example Lodge','Priest').status,'missing');

(async()=>{
  let state={members:[member,{id:'offline-only',registry:'12002',firstName:'Offline',lastName:'Member'}],settings:{},lodgeOfficers:local.lodgeOfficers};
  let sync={version:1,dirty:false};
  const pull={...context,db:state,localSaveQueue:Promise.resolve(),vaultRecord:{salt:'test'},vaultKey:'test',
    syncFetch:async()=>({ok:true,version:2,record:{salt:'test',iv:'iv',ciphertext:'data'}}),
    crypto:{subtle:{decrypt:async()=>Buffer.from(JSON.stringify(remote))}},fromB64:x=>x,
    dec:{decode:x=>x.toString()},writeSync:patch=>Object.assign(sync,patch),
    enterApp:next=>{pull.db=next},sealState:async()=>{},localStorage:{setItem(){throw Error('Must not replace the local copy when it has extra members')}}};
  vm.createContext(pull);
  vm.runInContext(source.slice(source.indexOf('  function mergeStates('),source.indexOf('  async function syncAfterUnlock(')),pull);
  vm.runInContext(source.slice(source.indexOf('  async function pullSync('),source.indexOf('  async function pushSync()')),pull);
  await pull.pullSync(false);
  assert.equal(pull.db.members.length,2);
  assert.equal(sync.dirty,true);
  assert.ok(pull.db.lodgeOfficers[key]);

  let release, stored=[],started=0;
  const saves={db:{},vaultKey:'test',syncUrl:()=> 'url',syncPushing:false,syncAgain:false,
    localSaveQueue:Promise.resolve(),stampChanges(){},writeSync(){},pushSync(){},
    sealState:async()=>{const id=++started;if(id===1)await new Promise(r=>release=r);stored.push(id)}};
  vm.createContext(saves);
  vm.runInContext(source.slice(source.indexOf('  async function saveState()'),source.indexOf('  function showToast(')),saves);
  const first=saves.saveState(),second=saves.saveState();
  await new Promise(r=>setImmediate(r));assert.equal(started,1);release();await Promise.all([first,second]);
  assert.deepEqual(stored,[1,2]);
  console.log('Sync regressions passed: duplicate-ID officer links, member preservation, explicit deletions, ambiguous names, pull merging and ordered encryption.');
})().catch(error=>{console.error(error);process.exit(1)});

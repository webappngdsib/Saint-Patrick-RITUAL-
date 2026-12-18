const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname, '../grand-secretary.js'), 'utf8');
const body = source.slice(source.indexOf('  function applyFormRecord('), source.indexOf('  async function importFormSubmissions('));
const context = { db: {members: []}, crypto: require('node:crypto').webcrypto,
  FORM_FIELDS: ['firstName','lastName','email','lodge','initiationDate'],
  FORM_DATES: new Set(['initiationDate']), normaliseCountry: x => x,
  fullName: m => `${m.firstName} ${m.lastName}`, nextRegistryNumber: () => '12001' };
vm.createContext(context); vm.runInContext(body, context);
const record = {firstName:'TEST',lastName:'MEMBER',email:'test@example.org',lodge:'Example',
  source:'email',emailSourceId:'a'.repeat(64),grandMaster:'yes',grandMasterTitle:'Example',grandMasterBody:'Example Body',grandMasterYear:'2025'};
assert.equal(context.applyFormRecord(record, '2026-12-18'), 'added');
assert.equal(context.db.members[0].registry, '12001');
assert.equal(context.db.members[0].grandMasterYear, '2025');
context.db.members[0].lodge = 'Edited lodge';
assert.equal(context.applyFormRecord(record, '2026-12-18'), 'skipped');
assert.equal(context.applyFormRecord({...record,emailSourceId:'b'.repeat(64)}, ''), 'skipped');
assert.equal(context.db.members[0].lodge, 'Edited lodge');
assert.equal(context.applyFormRecord({...record,firstName:'OTHER',emailSourceId:'c'.repeat(64)}, ''), 'conflict');
assert.equal(context.applyFormRecord({...record,email:'other@example.org',emailSourceId:'c'.repeat(64)}, ''), 'conflict');
assert.equal(context.db.members.length, 1);
assert.equal(context.applyFormRecord({...record,source:undefined}, ''), 'updated');
console.log('Email add, duplicate, conflict, preservation, top-rank and existing form tests passed.');

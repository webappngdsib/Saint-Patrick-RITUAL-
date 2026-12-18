const assert = require('node:assert/strict');
const model = require('../lodge-officers.js');
const lodge = 'ATHENIAN SHAMROCK LODGE';
const members = [
  {id:'one',firstName:'Dimitrios',lastName:'Skiadopoulos'},
  {id:'two',firstName:'Anastasios',lastName:'Albanis'},
  {id:'three',firstName:'Spyridon',lastName:'Doukas'},
  {id:'four',firstName:'Test',lastName:'Member'},
];
assert.equal(model.roles.length, 8);
assert.equal(model.resolve({}, members, lodge, 'Knight Commander').memberId, 'one');
assert.equal(model.resolve({}, members, lodge, 'Priest').memberId, 'two');
assert.equal(model.resolve({}, members, lodge, 'Senior Warden').memberId, 'three');
assert.equal(model.resolve({}, [], lodge, 'Knight Commander').name, 'Dimitrios Skiadopoulos');
assert.equal(model.resolve({}, [], lodge, 'Knight Commander').status, 'pending');
assert.equal(model.resolve({}, members, 'Limerick Lodge', 'Knight Commander').status, 'vacant');
let state = model.assign({}, members, lodge, 'Knight Commander', '', 100);
assert.equal(model.resolve(state, members, lodge, 'Knight Commander').status, 'vacant');
state = model.assign(state, members, lodge, 'Junior Warden', 'four', 101);
const combined = model.assign(state, members, lodge, 'Sentinel', 'four', 102);
assert.equal(model.resolve(combined, members, lodge, 'Sentinel').memberId, 'four');
assert.equal(model.resolve(combined, members, lodge, 'Junior Warden').memberId, 'four');
assert.throws(() => model.assign(state, members, lodge, 'Registrar', 'unknown', 102), /no longer/);
assert.equal(model.resolve(state, [], lodge, 'Junior Warden').status, 'missing');
const otherLodge = model.assign({}, members, 'Limerick Lodge', 'Sentinel', 'four', 102);
const merged = model.merge(state, otherLodge);
assert.equal(model.resolve(merged, members, lodge, 'Junior Warden').memberId, 'four');
assert.equal(model.resolve(merged, members, 'Limerick Lodge', 'Sentinel').memberId, 'four');
const cleared = model.assign({}, members, lodge, 'Junior Warden', '', 103);
assert.equal(model.resolve(model.merge(state, cleared), members, lodge, 'Junior Warden').status, 'vacant');
assert.equal(model.resolve(model.merge(cleared, state), members, lodge, 'Junior Warden').status, 'vacant');
assert.deepEqual(model.merge(state, undefined), state);
assert.equal(model.resolve(state, members, 'athenian  shamrock lodge', 'Junior Warden').memberId, 'four');
// Duplicate names are not automatically linked to an arbitrary member.
assert.equal(model.resolve({}, [...members, {...members[0],id:'duplicate'}], lodge, 'Knight Commander').status, 'pending');
const restored = JSON.parse(JSON.stringify(state));
assert.equal(model.resolve(restored, members, lodge, 'Junior Warden').memberId, 'four');
console.log('Eight roles, prefills, member links, vacancies, validation, per-Lodge isolation, sync merging and backup round trip passed.');

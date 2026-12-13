'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requestKeys, responseKeys } = require('./services.cjs');

test('request candidates: literal, reassignment, bracket and dot writes', () => {
  assert.deepEqual(requestKeys('', '{"bid":1,"place":"A1"}'), ['bid','place']);
  assert.deepEqual(requestKeys('var p:Object = {"old":1}; p = {"bid":1}; p["place"]="A1"; p.rise_lev=5;', 'p'), ['bid','place','rise_lev']);
  assert.deepEqual(requestKeys('p = {}; q.bid=1;', 'p'), []);
});
test('response candidates: direct chains, dynamic keys and method calls', () => {
  assert.deepEqual(responseKeys({first:'r', body:'r[SendAndSelect.DATAS].building.tower; r.data[UserData.UMAP].score; r.data[name]; r.data.toString();'}), ['data','data.[name]','data.building.tower','data.umap.score']);
  assert.deepEqual(responseKeys(undefined), []);
});
test('aliases are outside the candidate extractor contract', () => {
  assert.deepEqual(responseKeys({first:'r',body:'var p:Object=r.data; p.gold;'}), ['data']);
});

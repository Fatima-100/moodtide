// A43: which errors mean "the database is down". No database needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isDbDown } from '../src/dberrors.js';

test('connection errors count as "database down"', () => {
  assert.equal(isDbDown(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), true);
  assert.equal(isDbDown(Object.assign(new Error('x'), { code: '57P01' })), true, 'admin shutdown');
  assert.equal(isDbDown(new Error('Connection terminated unexpectedly')), true);
  assert.equal(isDbDown(new Error('timeout exceeded when trying to connect')), true);
  const agg = Object.assign(new Error(''), { errors: [{ code: 'ECONNREFUSED' }, { code: 'ECONNREFUSED' }] });
  assert.equal(isDbDown(agg), true, 'IPv4 and IPv6 both refused');
});

test('bugs, bad input and slow queries do not count', () => {
  assert.equal(isDbDown(Object.assign(new Error('dup'), { code: '23505' })), false);
  assert.equal(isDbDown(Object.assign(new Error('statement timeout'), { code: '57014' })), false, 'one slow query is not an outage');
  assert.equal(isDbDown(new TypeError("Cannot read properties of undefined (reading 'id')")), false);
  assert.equal(isDbDown(Object.assign(new Error('bad'), { status: 400 })), false);
  assert.equal(isDbDown(null), false);
  assert.equal(isDbDown(undefined), false);
});

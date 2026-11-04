import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, tokenHash } from '../src/auth.js';
test('salted password hash verifies correct password and rejects wrong password', async () => {
  const hash = await hashPassword('Testing-password-123');
  assert.equal(await verifyPassword('Testing-password-123', hash), true);
  assert.equal(await verifyPassword('wrong', hash), false);
  assert.notEqual(hash, await hashPassword('Testing-password-123'));
});
test('malformed hashes are rejected', async () => {
  assert.equal(await verifyPassword('test', 'invalid'), false);
});
test('session token is stored as a digest', () => {
  assert.equal(tokenHash('secret').length, 64);
  assert.notEqual(tokenHash('secret'), 'secret');
});
test('malformed hash suffix and non-string values are rejected', async () => {
  const hash = await hashPassword('Test-password-123');
  assert.equal(await verifyPassword('Test-password-123', hash + ':extra'), false);
  assert.equal(await verifyPassword(null, hash), false);
  assert.equal(await verifyPassword('test', null), false);
});

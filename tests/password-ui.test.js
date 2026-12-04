import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_MIN_LENGTH,
  passwordLengthHint,
  passwordLengthPercent,
  passwordToggleLabel,
} from '../public/js/shared/password.js';

test('password field helpers describe length and toggle state', () => {
  assert.equal(PASSWORD_MIN_LENGTH, 12);
  assert.equal(passwordLengthHint(''), '已輸入 0 / 12 字元');
  assert.equal(passwordLengthHint('abc'), '已輸入 3 / 12 字元');
  assert.equal(passwordLengthHint('abcdefghijkl'), '已符合 12 字元長度要求');
  assert.equal(passwordLengthHint('😀😀😀😀😀😀😀😀😀😀😀😀'), '已符合 12 字元長度要求');
  assert.equal(passwordLengthPercent(''), 0);
  assert.equal(passwordLengthPercent('abcdef'), 50);
  assert.equal(passwordLengthPercent('abcdefghijkl'), 100);
  assert.equal(passwordLengthPercent('abcdefghijklmnop'), 100);
  assert.equal(passwordToggleLabel(false, '目前密碼'), '顯示目前密碼');
  assert.equal(passwordToggleLabel(true, '目前密碼'), '隱藏目前密碼');
});

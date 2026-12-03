import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../src/application.js';
import { tokenHash } from '../src/auth.js';
import { resetPassword, validateResetToken } from '../src/password-reset.js';
import { createMailer } from '../src/mailer.js';

test('malformed reset links and short passwords fail before database access', async () => {
  const database = {
    query() {
      throw new Error('Unexpected database access');
    },
    connect() {
      throw new Error('Unexpected database access');
    },
  };
  for (const token of [undefined, '', 'a'.repeat(63), 'z'.repeat(64), ['a'.repeat(64)]]) {
    await assert.rejects(validateResetToken(database, token), { status: 400 });
  }
  await assert.rejects(resetPassword(database, 'a'.repeat(64), 'short'), { status: 400 });
});

test('password recovery uses one public response, hashes its token and limits requests', async (t) => {
  let issued;
  let delivered;
  let complete;
  const sent = new Promise((resolve) => {
    complete = resolve;
  });
  const database = {
    async query(sql, parameters) {
      return {
        rows: parameters[0] === 'known@example.invalid' ? [{ uid: 'C1' }] : [],
        rowCount: parameters[0] === 'known@example.invalid' ? 1 : 0,
      };
    },
    async connect() {
      return {
        async query(sql, parameters) {
          if (sql.includes('RETURNING p.uid')) {
            issued = parameters;
            return { rows: [{ uid: 'C1' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };
  const mailer = {
    async sendPasswordReset(message) {
      delivered = message;
      complete();
    },
  };
  const app = createApp({ database, mailer });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/forgot-password`;
  const post = (email) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
  const unknown = await post('unknown@example.invalid');
  const known = await post(' Known@example.invalid ');
  assert.equal(unknown.status, 202);
  assert.equal(known.status, 202);
  assert.deepEqual(await known.json(), await unknown.json());
  await sent;
  assert.equal(delivered.to, 'known@example.invalid');
  assert.match(delivered.token, /^[a-f0-9]{64}$/);
  assert.equal(issued[0], 'C1');
  assert.equal(issued[1], tokenHash(delivered.token));
  assert.notEqual(issued[1], delivered.token);
  assert.equal(issued[2], 900);
  assert.equal(issued[3], 840);
  for (let attempt = 0; attempt < 3; attempt++)
    assert.equal((await post('unknown@example.invalid')).status, 202);
  assert.equal((await post('unknown@example.invalid')).status, 429);
});

test('mail configuration requires a trusted reset URL and complete SMTP credentials', () => {
  assert.equal(createMailer({}), null);
  assert.throws(() => createMailer({ SMTP_USER: 'test@example.invalid' }));
  const env = {
    SMTP_USER: 'test@example.invalid',
    SMTP_PASS: 'test-placeholder',
    APP_BASE_URL: 'http://untrusted.example.invalid',
  };
  assert.throws(() => createMailer(env));
  assert.throws(() =>
    createMailer({ ...env, APP_BASE_URL: 'https://user:password@example.invalid' }),
  );
  assert.equal(
    typeof createMailer({ ...env, APP_BASE_URL: 'https://example.invalid' }).sendPasswordReset,
    'function',
  );
});

test('password reset token verification uses POST JSON body instead of GET query', async (t) => {
  const validToken = 'a'.repeat(64);
  const validDigest = tokenHash(validToken);
  const database = {
    async query(sql, parameters) {
      if (sql.includes('reset_token_hash = $1')) {
        const matched = parameters[0] === validDigest;
        return { rows: matched ? [{ uid: 'C1' }] : [], rowCount: matched ? 1 : 0 };
      }
      throw new Error('Unexpected query in reset verification test');
    },
  };
  const app = createApp({ database, logger: { error() {} } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // Old GET endpoint with token in URL query is no longer exposed.
  assert.equal((await fetch(`${base}/api/reset-password?token=${validToken}`)).status, 404);

  const ok = await fetch(`${base}/api/reset-password/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: validToken }),
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { valid: true });

  const bad = await fetch(`${base}/api/reset-password/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'b'.repeat(64) }),
  });
  assert.equal(bad.status, 400);
});

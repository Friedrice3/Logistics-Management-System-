import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const SCAN_EXTENSIONS = new Set(['.md', '.js', '.mjs', '.sql', '.html', '.css', '.json']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'certs']);
const SKIP_FILES = new Set(['package-lock.json', 'tests/security-hygiene.test.js']);

const SECRET_RULES = [
  {
    name: 'Supabase pooler host',
    pattern: new RegExp('pooler' + '\\.supabase\\.com', 'i'),
  },
  {
    name: 'Non-placeholder Supabase project URL',
    pattern: new RegExp('https?://(?!YOUR_[A-Z_]+\\.)[a-z0-9-]+\\.supabase\\.co\\b', 'i'),
  },
  {
    name: 'Non-local PostgreSQL connection URI',
    pattern: new RegExp(
      'postgres(?:ql)?://[^@\\s]+@(?!127\\.0\\.0\\.1\\b|localhost\\b|db\\.YOUR_PROJECT_REF\\.supabase\\.co\\b)[^\\s\'"`)]+',
      'i',
    ),
  },
  {
    name: 'Supabase secret API key',
    pattern: new RegExp('sb_' + 'secret_[A-Za-z0-9_-]+'),
  },
  {
    name: 'Brevo API key',
    pattern: new RegExp('xkey' + 'sib-[A-Za-z0-9-]+'),
  },
];

function findLeaks(content) {
  const hits = [];
  const lines = content.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const rule of SECRET_RULES) {
      if (rule.pattern.test(line)) {
        hits.push({ line: index + 1, rule: rule.name });
      }
    }
  }
  return hits;
}

async function collectFiles(directory, relative = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.env')) continue;
    const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await collectFiles(path.join(directory, entry.name), nextRelative)));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(nextRelative)) continue;
      if (SCAN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push({ fullPath: path.join(directory, entry.name), relative: nextRelative });
      }
    }
  }
  return files;
}

test('secret scanner catches real Supabase URIs and keys while allowing local placeholders', () => {
  assert.equal(
    findLeaks('postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lms_orders_test_example').length,
    0,
  );
  assert.equal(
    findLeaks(
      'postgresql://postgres:YOUR_ENCODED_DATABASE_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres',
    ).length,
    0,
  );
  assert.ok(findLeaks('aws-1-ap-northeast-1.pooler.' + 'supabase.com').length > 0);
  assert.ok(findLeaks('https://abcd1234.' + 'supabase.co').length > 0);
  assert.ok(findLeaks('postgresql://user:pass@remote.example.com:5432/postgres').length > 0);
  assert.ok(findLeaks('sb_' + 'secret_abc12345').length > 0);
  assert.ok(findLeaks('xkey' + 'sib-abc12345-xyz').length > 0);
});

test('repository docs and source files do not contain real database URIs or secrets', async () => {
  const files = await collectFiles(repoRoot);
  assert.ok(files.length > 0);
  const violations = [];
  for (const file of files) {
    const content = await readFile(file.fullPath, 'utf8');
    for (const hit of findLeaks(content)) {
      violations.push(`${file.relative}:${hit.line} (${hit.rule})`);
    }
  }
  assert.deepEqual(violations, []);
});

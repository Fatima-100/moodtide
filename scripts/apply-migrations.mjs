#!/usr/bin/env node
// Applies db/init/19..27 SQL migrations in order using Node's pg client (no psql needed, native UTF-8).
// Usage:
//   $env:TARGET_DATABASE_URL="postgresql://..." ; node scripts/apply-migrations.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const connStr = process.env.TARGET_DATABASE_URL;
if (!connStr) {
  console.error('Missing TARGET_DATABASE_URL environment variable.');
  process.exit(1);
}

const files = readdirSync('db/init')
  .filter((f) => /^(19|2[0-7])_.*\.sql$/.test(f))
  .sort();

const client = new pg.Client({ connectionString: connStr, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();
  console.log(`Connected. Applying ${files.length} migrations (19..27)...`);
  for (const file of files) {
    const sql = readFileSync(join('db/init', file), 'utf8');
    process.stdout.write(`  Applying ${file}... `);
    await client.query(sql);
    console.log('OK');
  }
  console.log('All migrations 19..27 applied cleanly!');
} finally {
  await client.end().catch(() => {});
}

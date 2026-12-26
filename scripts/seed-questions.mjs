#!/usr/bin/env node
// Convert docs/02 sample questions to JSON (for POST /api/questions/import) and optionally call the seed endpoint.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let yaml;
try { yaml = require('js-yaml'); } catch { console.error('需要 js-yaml；请先 npm install'); process.exit(2); }

const input = process.argv[2];
const output = process.argv[3] ?? '-';
if (!input) { console.error('用法: node scripts/seed-questions.mjs <docs yaml sample> [output.json]'); process.exit(1); }
const raw = fs.readFileSync(input, 'utf8');
const doc = yaml.load(raw, { json: true });
const items = (Array.isArray(doc) ? doc : [doc]).map((q) => {
  const out = { ...q };
  if (out.must_know !== undefined) out.must_know = Boolean(out.must_know);
  if (out.options && !Array.isArray(out.options)) out.options = Object.entries(out.options).map(([k, v]) => `${k}: ${v}`);
  return out;
});
const json = JSON.stringify(items, null, 2);
if (output === '-') process.stdout.write(json + '\n');
else fs.writeFileSync(output, json);
console.log(`wrote ${items.length} item(s) to ${output}`);

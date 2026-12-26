#!/usr/bin/env node
// Convert question YAML files (docs/02 format) to a JSON array for POST /api/questions/import
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let yaml;
try {
  yaml = require('js-yaml');
} catch {
  console.error('需要 js-yaml 依赖；请先 npm install js-yaml');
  process.exit(2);
}

const input = process.argv[2];
const output = process.argv[3] ?? '-';
if (!input) {
  console.error('用法: node scripts/yaml-to-json.mjs <input.yaml> [output.json]');
  process.exit(1);
}
const raw = fs.readFileSync(input, 'utf8');
const doc = yaml.load(raw, { json: true });
const items = Array.isArray(doc) ? doc : [doc];
const normalized = items.map((q) => {
  const out = { ...q };
  if (out.must_know !== undefined) out.must_know = Boolean(out.must_know);
  if (out.options && !Array.isArray(out.options)) {
    // map {A: "text"} to ["A: text"]
    out.options = Object.entries(out.options).map(([k, v]) => `${k}: ${v}`);
  }
  return out;
});
const json = JSON.stringify(normalized, null, 2);
if (output === '-') process.stdout.write(json + '\n');
else fs.writeFileSync(output, json);

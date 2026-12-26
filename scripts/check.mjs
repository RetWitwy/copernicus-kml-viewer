#!/usr/bin/env node
/* Static checks: JS syntax, JSON validity and manifest file references. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);

const jsFiles = [
  'parser.js', 'bridge.js', 'content.js', 'popup.js',
  'scripts/check.mjs', 'scripts/check-version.mjs', 'scripts/package.mjs', 'scripts/sync-test.mjs',
  'test/parser.test.mjs', 'test/viewer.test.mjs'
];
for (const f of jsFiles) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });

function readJson(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }

const manifest = readJson('manifest.json');
readJson('package.json');
readJson('_locales/en/messages.json');
readJson('_locales/tr/messages.json');

/* every file the manifest references must exist */
const referenced = [];
if (manifest.action && manifest.action.default_popup) referenced.push(manifest.action.default_popup);
Object.values(manifest.icons || {}).forEach((p) => referenced.push(p));
Object.values((manifest.action && manifest.action.default_icon) || {}).forEach((p) => referenced.push(p));
(manifest.content_scripts || []).forEach((cs) => {
  (cs.js || []).forEach((p) => referenced.push(p));
  (cs.css || []).forEach((p) => referenced.push(p));
});
(manifest.web_accessible_resources || []).forEach((w) => (w.resources || []).forEach((p) => referenced.push(p)));

const missing = referenced.filter((p) => !fs.existsSync(path.join(root, p)));
if (missing.length) {
  console.error('Files referenced by manifest.json but missing:', missing);
  process.exit(1);
}

console.log('All checks passed.');

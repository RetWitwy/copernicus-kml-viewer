#!/usr/bin/env node
/* Ensures manifest.json version matches the release tag (v1.0.0) and that the
   CHANGELOG has an entry for it.
   Usage: node scripts/check-version.mjs [vX.Y.Z]   (or GITHUB_REF_NAME env var) */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const tag = process.argv[2] || process.env.GITHUB_REF_NAME || '';

if (!tag) {
  console.log('manifest version: ' + manifest.version + ' (no tag given, nothing to compare)');
  process.exit(0);
}

const tagVersion = String(tag).replace(/^v/, '');
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');

if (manifest.version !== tagVersion) {
  console.error(`Tag ${tag} does not match manifest version ${manifest.version}.`);
  process.exit(1);
}
if (!changelog.includes(`[${tagVersion}]`)) {
  console.error(`CHANGELOG.md has no [${tagVersion}] section.`);
  process.exit(1);
}
console.log(`Version OK: ${tag} matches manifest.json and CHANGELOG.md.`);

#!/usr/bin/env node
/* Copies the extension sources into test/ so the HTML test pages stay in sync. */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const files = ['parser.js', 'bridge.js', 'content.js', 'styles.css'];

for (const f of files) {
  fs.copyFileSync(path.join(root, f), path.join(root, 'test', f));
  console.log('synced test/' + f);
}

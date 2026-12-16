#!/usr/bin/env node
/* Builds output/copernicus-kml-viewer-<version>.zip with only the files the
   browser needs (development files such as test/, docs/ or scripts/ are excluded). */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);

const version = JSON.parse(fs.readFileSync('manifest.json', 'utf8')).version;
const outDir = path.join(root, 'output');
fs.mkdirSync(outDir, { recursive: true });
const zipPath = path.join(outDir, `copernicus-kml-viewer-${version}.zip`);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const entries = [
  'manifest.json', 'popup.html', 'popup.js',
  'parser.js', 'bridge.js', 'content.js', 'styles.css',
  'icons', '_locales'
];

if (process.platform === 'win32') {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ckml-pkg-'));
  for (const e of entries) fs.cpSync(e, path.join(stage, e), { recursive: true });
  const ps = `Compress-Archive -Path '${stage}\\*' -DestinationPath '${zipPath}' -Force`;
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'inherit' });
  fs.rmSync(stage, { recursive: true, force: true });
} else {
  execFileSync('zip', ['-r', '-q', zipPath, ...entries], { stdio: 'inherit' });
}

const listed = [];
function walk(p) {
  const full = path.join(root, p);
  if (fs.statSync(full).isDirectory()) {
    for (const child of fs.readdirSync(full)) walk(path.join(p, child));
  } else {
    listed.push(p.split(path.sep).join('/'));
  }
}
for (const e of entries) walk(e);

console.log(`ZIP: ${zipPath}`);
console.log(`Size: ${fs.statSync(zipPath).size} bytes`);
console.log(`Files (${listed.length}):`);
for (const f of listed.sort()) console.log(' - ' + f);

#!/usr/bin/env node
/**
 * Initial JavaScript budget for the web app (M1 UI audit E-6 P2-4). Counts the scripts the browser
 * must download before the first screen: the entry module plus every `modulepreload` in
 * apps/web/dist/index.html. Lazy route chunks are not counted. Run after `npm run build`.
 *
 * Budget: 560 KiB raw. M2 measured 504 KiB raw / 158 KiB gzip (Vite reports 516 kB, decimal);
 * M1 shipped one 609 kB file.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export const BUDGET_BYTES = 560 * 1024;

/** The script paths an HTML page loads up front (entry module and modulepreload links). */
export function initialScripts(html) {
  const paths = new Set();
  for (const match of html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+\.js)"/g)) {
    paths.add(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+\.js)"/g)) {
    paths.add(match[1]);
  }
  return [...paths];
}

function main() {
  const dist = resolve(import.meta.dirname, '../apps/web/dist');
  const indexHtml = resolve(dist, 'index.html');
  if (!existsSync(indexHtml)) {
    console.error('apps/web/dist/index.html is missing. Run `npm run build` first.');
    process.exit(2);
  }
  const scripts = initialScripts(readFileSync(indexHtml, 'utf8'));
  let raw = 0;
  let gzip = 0;
  for (const path of scripts) {
    const file = resolve(dist, `.${path}`);
    raw += statSync(file).size;
    gzip += gzipSync(readFileSync(file)).length;
    console.log(`  ${path}  ${(statSync(file).size / 1024).toFixed(1)} KiB`);
  }
  const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;
  console.log(`Initial JS: ${kb(raw)} raw, ${kb(gzip)} gzip (budget ${kb(BUDGET_BYTES)} raw)`);
  if (raw > BUDGET_BYTES) {
    console.error('Initial JS is over budget. Lazy-load the new screen or library instead.');
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

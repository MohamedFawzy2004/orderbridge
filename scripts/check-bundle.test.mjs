import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialScripts } from './check-bundle.mjs';

test('counts the entry module and modulepreload links, not lazy chunks', () => {
  const html = `<!doctype html><head>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/states-def.js">
    <link rel="stylesheet" crossorigin href="/assets/index-ghi.css">
  </head>`;
  assert.deepEqual(initialScripts(html), ['/assets/index-abc.js', '/assets/states-def.js']);
});

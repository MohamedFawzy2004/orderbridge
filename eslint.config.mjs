// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * Lint rules that encode architecture (T-078, ADR-0001):
 *  - a domain module may use another module only through its `index.js` (public surface);
 *  - HTTP plumbing and app wiring may use modules only through `index.js`;
 *  - the web app never imports server code;
 *  - no `dangerouslySetInnerHTML`, `eval` or `new Function` (SEC-013, XSS).
 */
const moduleBoundary = {
  regex: '^\\.\\./(?!\\.)[^/]+/(?!index\\.js$).+',
  message: 'Import another module only through its index.js (public surface).',
};
const fromOutsideModules = {
  regex: '(^|/)modules/[^/]+/(?!index\\.js$).+',
  message: 'Import a module only through its index.js.',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'apps/api/src/generated/**',
      'playwright-report/**',
      'test-results/**',
      'e2e/evidence/**',
      'docs/**',
      'prompts/**',
      '.claude/**',
      '.impeccable/**',
      // Third-party agent skill files (not product code; not linted or formatted here).
      '.agents/**',
      '.e2e-mail/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      eqeqeq: ['error', 'smart'],
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['apps/api/src/modules/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [moduleBoundary] }] },
  },
  {
    files: ['apps/api/src/http/**/*.ts', 'apps/api/src/app.ts', 'apps/api/src/server.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [fromOutsideModules] }] },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(apps/)?api/(src|prisma|test)(/|$)|^@orderbridge/api(/|$)',
              message:
                'The web app must not import server code; share types via @orderbridge/contracts.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Raw HTML injection is not allowed (XSS, SEC-013).',
        },
      ],
    },
  },
  {
    // NFR-019: money is exact. No binary floats where amounts are parsed or computed.
    files: [
      'packages/contracts/src/money.ts',
      'apps/web/src/pages/orders/money.ts',
      'apps/api/src/modules/returns/state.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.name=/^(parseFloat|Number)$/]',
          message: 'Money must not pass through a binary float (NFR-019).',
        },
        {
          selector: 'CallExpression[callee.object.name=/^(Number|Math)$/]',
          message: 'Money must not pass through Number/Math helpers (NFR-019).',
        },
        {
          selector: "UnaryExpression[operator='+'][argument.type!='Literal']",
          message: 'Unary + converts to a binary float (NFR-019).',
        },
      ],
    },
  },
  {
    // Scripts and tests may print.
    files: [
      'scripts/**/*.mjs',
      '**/*.test.ts',
      '**/*.test.tsx',
      'e2e/**/*.ts',
      'e2e/**/*.mjs',
      'apps/api/prisma-seed/**/*.ts',
      'apps/api/scripts/**/*.mjs',
      'tools/**/*.mjs',
    ],
    rules: { 'no-console': 'off' },
  },
);

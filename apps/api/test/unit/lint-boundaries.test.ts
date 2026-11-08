import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/** T-078: the architecture rules in eslint.config.mjs really fire (and do not fire on allowed code). */
const root = resolve(import.meta.dirname, '../../../..');
const eslint = new ESLint({ cwd: root });

async function ruleIds(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, file) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('architecture lint rules (T-078)', () => {
  it('blocks a module reaching into another module’s internals', async () => {
    const ids = await ruleIds(
      "export { WorkspaceService } from '../workspaces/service.js';\n",
      'apps/api/src/modules/identity/x.ts',
    );
    expect(ids).toContain('no-restricted-imports');
  });

  it('allows a module to use another module’s index.js', async () => {
    const ids = await ruleIds(
      "export { recordAudit } from '../audit/index.js';\n",
      'apps/api/src/modules/identity/x.ts',
    );
    expect(ids).not.toContain('no-restricted-imports');
  });

  it('blocks HTTP plumbing importing module internals', async () => {
    const ids = await ruleIds(
      "export { csrfTokenFor } from '../modules/identity/sessions.js';\n",
      'apps/api/src/http/x.ts',
    );
    expect(ids).toContain('no-restricted-imports');
  });

  it('blocks the web app importing server code', async () => {
    const ids = await ruleIds(
      "export { createApp } from '../../api/src/app.js';\n",
      'apps/web/src/x.ts',
    );
    expect(ids).toContain('no-restricted-imports');
  });

  it('blocks dangerouslySetInnerHTML in the web app', async () => {
    const code =
      'export const X = (p: { h: string }) => <div dangerouslySetInnerHTML={{ __html: p.h }} />;\n';
    expect(await ruleIds(code, 'apps/web/src/x.tsx')).toContain('no-restricted-syntax');
  });

  it('blocks eval everywhere', async () => {
    expect(
      await ruleIds('export const f = (s: string) => eval(s);\n', 'apps/api/src/x.ts'),
    ).toContain('no-eval');
  });
});

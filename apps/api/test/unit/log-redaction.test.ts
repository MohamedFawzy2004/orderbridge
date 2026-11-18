import { describe, expect, it } from 'vitest';
import { errorForLog } from '../../src/infra/logger.js';

/** T-040 (M7 slice 9): what an error may carry into a log line. Fictional values only. */
describe('errorForLog (T-040, NFR-008)', () => {
  it('keeps only the first line of a database client error, which quotes call arguments', () => {
    const error = Object.assign(
      new Error(
        '\nInvalid `prisma.customer.create()` invocation in\n/app/apps/api/dist/x.js:10:5\n\n' +
          '  data: { phone: "01001234567", addressLine1: "12 Example Street, Apt 4" }\n',
      ),
      { name: 'PrismaClientValidationError' },
    );
    const logged = JSON.stringify(errorForLog(error));
    expect(logged).toContain('Invalid `prisma.customer.create()` invocation in');
    expect(logged).not.toContain('01001234567');
    expect(logged).not.toContain('Example Street');
  });

  it('masks emails and long digit runs in other messages, and caps their length', () => {
    const error = new Error(
      `duplicate for someone.fictional@example.test and +20 100 123 4567 ${'x'.repeat(500)}`,
    );
    const logged = errorForLog(error);
    expect(logged.message).not.toContain('someone.fictional@example.test');
    expect(logged.message).not.toMatch(/100 123 4567/);
    expect(String(logged.message).length).toBeLessThanOrEqual(300);
  });

  it('keeps stack frames without the message line, and the error code', () => {
    const error = Object.assign(new Error('secret-in-message 01001234567'), { code: 'P2002' });
    const logged = errorForLog(error);
    expect(logged.code).toBe('P2002');
    expect(String(logged.stack)).toMatch(/^\s+at /);
    expect(String(logged.stack)).not.toContain('secret-in-message');
  });

  it('accepts anything thrown', () => {
    expect(errorForLog(undefined)).toEqual({ name: 'Error', message: '' });
    expect(errorForLog('text')).toEqual({ name: 'Error', message: '' });
  });
});

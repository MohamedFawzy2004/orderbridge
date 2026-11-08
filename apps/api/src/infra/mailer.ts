import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Outbound email. No provider is approved yet (DR-018), so M1 ships only:
 *  - `dev-file`: writes each message as JSON into a git-ignored local folder (development, e2e);
 *  - `memory`: keeps messages in memory (integration tests);
 *  - `disabled`: drops messages (the only value allowed in staging/production until DR-018).
 * Message bodies contain one-time links and are never written to logs.
 */
export type MailKind =
  'email_verification' | 'registration_attempt_existing' | 'password_reset' | 'invitation';

export interface MailMessage {
  kind: MailKind;
  to: string;
  subject: string;
  text: string;
  link?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
  lastTo(to: string, kind?: MailKind): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to && (!kind || m.kind === kind));
  }
}

export class DevFileMailer implements Mailer {
  private readonly dir: string;
  constructor(dir: string) {
    this.dir = resolve(dir);
    mkdirSync(this.dir, { recursive: true });
  }
  async send(message: MailMessage): Promise<void> {
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${message.kind}-${randomUUID()}.json`;
    writeFileSync(join(this.dir, name), JSON.stringify(message, null, 2), { mode: 0o600 });
  }
}

export class DisabledMailer implements Mailer {
  async send(): Promise<void> {
    /* intentionally empty until an email provider is approved (DR-018) */
  }
}

export function createMailer(transport: 'dev-file' | 'memory' | 'disabled', dir: string): Mailer {
  if (transport === 'dev-file') return new DevFileMailer(dir);
  if (transport === 'memory') return new MemoryMailer();
  return new DisabledMailer();
}

import argon2 from 'argon2';
import type { Config } from '../../config.js';

/** Argon2id hashing (SEC-001). Parameters come from validated config and are recorded in the M1 report. */
export class PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  constructor(private readonly params: Config['argon2']) {}

  hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id, ...this.params });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /**
   * Runs a verification against a throw-away hash so that "no such user" costs about as much time
   * as "wrong password" (T-036 enumeration resistance).
   */
  async verifyAgainstDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash('not-a-real-password-for-timing-only');
    await this.verify(await this.dummyHash, password);
    return false;
  }
}

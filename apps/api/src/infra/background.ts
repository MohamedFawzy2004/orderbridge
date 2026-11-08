import type { Logger } from './logger.js';

/**
 * In-process background work that must not delay, or show through, an HTTP response. For example,
 * the account-specific half of register and password reset runs here: whether the account exists
 * then changes neither the response nor its timing (SEC-002).
 *
 * Failures are logged by task name with the error name and message only; a task must not put
 * personal data in its error messages. Work here is lost if the process dies. A durable outbox
 * replaces this before staging (readiness report E-4).
 */
export class BackgroundTasks {
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly logger: Logger) {}

  run(name: string, task: () => Promise<void>): void {
    const promise: Promise<void> = Promise.resolve()
      .then(task)
      .catch((error: unknown) => {
        this.logger.error(
          { task: name, err: { name: (error as Error)?.name, message: (error as Error)?.message } },
          'background task failed',
        );
      })
      .finally(() => {
        this.pending.delete(promise);
      });
    this.pending.add(promise);
  }

  /** Waits for all queued work, including work queued while waiting (tests and shutdown). */
  async drain(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }
}

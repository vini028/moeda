import { Injectable } from '@nestjs/common';

export interface JobContext {
  attemptsMade: number;
  attempts: number;
}

export type QueueJobHandler = (
  data: Record<string, unknown>,
  context: JobContext,
) => Promise<void>;

/**
 * Decouples queue infrastructure from job handlers: handler modules register
 * themselves, so QueuesModule never imports the business modules (no cycles),
 * and the deterministic E2E in-memory queue can drive the exact same handlers.
 */
@Injectable()
export class QueueHandlerRegistry {
  private readonly handlers = new Map<string, Map<string, QueueJobHandler>>();

  register(queue: string, jobName: string, handler: QueueJobHandler): void {
    let byName = this.handlers.get(queue);
    if (!byName) {
      byName = new Map();
      this.handlers.set(queue, byName);
    }
    byName.set(jobName, handler);
  }

  async dispatch(
    queue: string,
    jobName: string,
    data: Record<string, unknown>,
    context: JobContext,
  ): Promise<void> {
    const handler = this.handlers.get(queue)?.get(jobName);
    if (!handler) {
      throw new Error(
        `Nenhum handler registrado para a fila ${queue} e job ${jobName}`,
      );
    }
    await handler(data, context);
  }

  has(queue: string, jobName: string): boolean {
    return this.handlers.get(queue)?.has(jobName) ?? false;
  }
}

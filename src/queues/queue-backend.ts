export interface EnqueueOptions {
  /** Deterministic hex sha256 id; prevents duplicate jobs for one event. */
  jobId?: string;
  /** Delayed execution in milliseconds. */
  delay?: number;
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
}

export interface QueueStats {
  queue: string;
  counts: QueueCounts;
}

/** Enforcement point for the rate/retry policy of a queue. */
export interface QueueBackend {
  enqueue(
    queue: string,
    name: string,
    data: Record<string, unknown>,
    options?: EnqueueOptions,
  ): Promise<string | undefined>;
  upsertScheduler(
    queue: string,
    schedulerId: string,
    cron: string,
    data: Record<string, unknown>,
  ): Promise<void>;
  getStats(): Promise<QueueStats[]>;
  shutdown(): Promise<void>;
}

import { Injectable } from '@nestjs/common';
import { QueueProducerService } from './queue-producer.service';
import type { QueueStats } from './queue-backend';

@Injectable()
export class QueueStatsService {
  constructor(private readonly producer: QueueProducerService) {}

  getStats(): Promise<QueueStats[]> {
    return this.producer.getStats();
  }
}

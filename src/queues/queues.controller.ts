import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import { QueueStatsService } from './queue-stats.service';

@Controller('queues')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class QueuesController {
  constructor(private readonly queueStatsService: QueueStatsService) {}

  @Get('stats')
  getStats() {
    return this.queueStatsService.getStats();
  }
}

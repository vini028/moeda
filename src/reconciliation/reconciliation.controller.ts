import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Body,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { currencySchema } from '../common/validation/field-schemas';
import { MANUAL_RECONCILIATION_TRIGGER } from '../db/schema/reconciliation-runs.schema';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { Roles } from '../guard/roles.decorator';
import { RolesGuard } from '../guard/roles.guard';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES, RECONCILIATION_JOB } from '../queues/queue.constants';
import { QueueProducerService } from '../queues/queue-producer.service';
import { listReconciliationRunsSchema } from './dto/list-reconciliation-runs.dto';
import type { ListReconciliationRunsDto } from './dto/list-reconciliation-runs.dto';
import { ReconciliationService } from './reconciliation.service';

@Controller('reconciliation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ReconciliationController {
  constructor(
    private readonly service: ReconciliationService,
    private readonly producer: QueueProducerService,
  ) {}

  @Get('runs')
  list(
    @Query(new ZodValidationPipe(listReconciliationRunsSchema))
    query: ListReconciliationRunsDto,
  ) {
    return this.service.list(query.limit, query.offset);
  }

  @Get('runs/:id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findById(id);
  }

  @Post('runs')
  @HttpCode(HttpStatus.ACCEPTED)
  async runByBody(
    @Body(new ZodValidationPipe(z.object({ currency: currencySchema })))
    body: { currency: string },
    @Req() request: AuthenticatedRequest,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    const jobId = deterministicJobId(
      QUEUE_NAMES.RECONCILIATION,
      RECONCILIATION_JOB,
      body.currency,
      `manual-${idempotencyKey}`,
    );
    await this.producer.enqueue(
      QUEUE_NAMES.RECONCILIATION,
      RECONCILIATION_JOB,
      {
        currency: body.currency,
        trigger: MANUAL_RECONCILIATION_TRIGGER,
        triggeredBy: request.user.id,
      },
      { jobId },
    );
    return { currency: body.currency, queued: true, jobId };
  }

  @Post(':currency/run')
  @HttpCode(HttpStatus.ACCEPTED)
  async run(
    @Param('currency', new ZodValidationPipe(currencySchema))
    currency: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const jobId = deterministicJobId(
      QUEUE_NAMES.RECONCILIATION,
      RECONCILIATION_JOB,
      currency,
      `manual-${request.user.id}-${Date.now()}`,
    );
    await this.producer.enqueue(
      QUEUE_NAMES.RECONCILIATION,
      RECONCILIATION_JOB,
      {
        currency,
        trigger: MANUAL_RECONCILIATION_TRIGGER,
        triggeredBy: request.user.id,
      },
      { jobId },
    );

    return { currency, queued: true, jobId };
  }
}

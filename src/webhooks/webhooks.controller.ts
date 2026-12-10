import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { Roles } from '../guard/roles.decorator';
import { RolesGuard } from '../guard/roles.guard';
import {
  createWebhookEndpointSchema,
  listWebhooksSchema,
  updateWebhookEndpointSchema,
} from './dto/webhook.dto';
import type {
  CreateWebhookEndpointDto,
  ListWebhooksDto,
  UpdateWebhookEndpointDto,
} from './dto/webhook.dto';
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { WebhooksService } from './webhooks.service';

@Controller('webhooks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class WebhooksController {
  constructor(private readonly service: WebhooksService) {}

  @Post('endpoints')
  create(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createWebhookEndpointSchema))
    body: CreateWebhookEndpointDto,
  ) {
    return this.service.createEndpoint(request.user.id, body);
  }

  @Get('endpoints')
  list(
    @Query(new ZodValidationPipe(listWebhooksSchema))
    query: ListWebhooksDto,
  ) {
    return this.service.listEndpoints(query.limit, query.offset);
  }

  @Delete('endpoints/:id')
  @HttpCode(HttpStatus.OK)
  deactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.deactivateEndpoint(id);
  }

  @Patch('endpoints/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateWebhookEndpointSchema))
    body: UpdateWebhookEndpointDto,
  ) {
    return this.service.updateEndpoint(id, body);
  }

  @Post('deliveries/:id/retry')
  @HttpCode(HttpStatus.OK)
  retryDelivery(
    @Param('id', ParseUUIDPipe) id: string,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return this.service.retryDelivery(id, idempotencyKey);
  }

  @Get('deliveries')
  deliveries(
    @Query(new ZodValidationPipe(listWebhooksSchema))
    query: ListWebhooksDto,
  ) {
    return this.service.listDeliveries(query.limit, query.offset);
  }
}

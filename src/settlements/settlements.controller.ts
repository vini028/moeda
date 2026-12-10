import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { sendIdempotent } from '../common/idempotency/idempotent-response.util';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { Roles } from '../guard/roles.decorator';
import { RolesGuard } from '../guard/roles.guard';
import { listSettlementsSchema } from './dto/list-settlements.dto';
import type { ListSettlementsDto } from './dto/list-settlements.dto';
import { SettlementsService } from './settlements.service';

@Controller('settlements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class SettlementsController {
  constructor(private readonly settlementsService: SettlementsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(listSettlementsSchema))
    query: ListSettlementsDto,
  ) {
    return this.settlementsService.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.settlementsService.findOne(id);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  async retry(
    @Param('id', ParseUUIDPipe) id: string,
    @IdempotencyKey() idempotencyKey: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.settlementsService.retry(
      request.user.id,
      idempotencyKey,
      id,
    );
    return sendIdempotent(response, result);
  }
}

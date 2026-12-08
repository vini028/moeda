import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { currencySchema } from '../common/validation/field-schemas';
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { sendIdempotent } from '../common/idempotency/idempotent-response.util';
import * as reserveOperationDto from './dto/reserve-operation.dto';
import { ReservesService } from './reserves.service';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';

@Controller('reserves')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ReservesController {
  constructor(private readonly reservesService: ReservesService) {}

  @Post(':currency/deposits')
  async deposit(
    @Param('currency', new ZodValidationPipe(currencySchema))
    currency: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(reserveOperationDto.reserveOperationSchema))
    body: reserveOperationDto.ReserveOperationDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.reservesService.deposit(
      currency,
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Post(':currency/withdrawals')
  async withdraw(
    @Param('currency', new ZodValidationPipe(currencySchema))
    currency: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(reserveOperationDto.reserveOperationSchema))
    body: reserveOperationDto.ReserveOperationDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.reservesService.withdraw(
      currency,
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Get(':currency')
  getSummary(
    @Param('currency', new ZodValidationPipe(currencySchema))
    currency: string,
  ) {
    return this.reservesService.getSummary(currency);
  }
}

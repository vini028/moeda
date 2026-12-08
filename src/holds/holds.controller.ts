import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { sendIdempotent } from '../common/idempotency/idempotent-response.util';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';
import * as holdDto from './dto/hold.dto';
import { HoldsService } from './holds.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class HoldsController {
  constructor(private readonly holdsService: HoldsService) {}

  @Post('accounts/:id/holds')
  async create(
    @Param('id', ParseUUIDPipe) accountId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(holdDto.createHoldSchema))
    body: holdDto.CreateHoldDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.holdsService.create(
      accountId,
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Post('holds/:id/release')
  async release(
    @Param('id', ParseUUIDPipe) holdId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(holdDto.holdActionSchema))
    body: holdDto.HoldActionDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.holdsService.release(
      holdId,
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Post('holds/:id/capture')
  async capture(
    @Param('id', ParseUUIDPipe) holdId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(holdDto.holdActionSchema))
    body: holdDto.HoldActionDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.holdsService.capture(
      holdId,
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Get('holds/:id')
  findOne(@Param('id', ParseUUIDPipe) holdId: string) {
    return this.holdsService.findById(holdId);
  }

  @Get('accounts/:id/holds')
  findByAccount(@Param('id', ParseUUIDPipe) accountId: string) {
    return this.holdsService.findByAccountId(accountId);
  }
}

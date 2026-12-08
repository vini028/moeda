import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AccountsService } from './accounts.service';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { currencySchema } from '../common/validation/field-schemas';
import { IdempotencyKey } from '../common/idempotency/idempotency-key.decorator';
import { sendIdempotent } from '../common/idempotency/idempotent-response.util';
import type { AuthenticatedRequest } from '../common/http/authenticated-request';
import * as createAccountDto from './dto/create-account.dto';
import * as transferAccountDto from './dto/transfer-account.dto';

@Controller('accounts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createAccountDto.createAccountSchema))
    body: createAccountDto.CreateAccountDto,
  ) {
    return this.accountsService.create(req.user.id, body);
  }

  @Get()
  findMine(@Req() req: AuthenticatedRequest) {
    return this.accountsService.findMine(req.user.id);
  }

  @Get('system/:currency/summary')
  @Roles('admin')
  getSystemSummary(
    @Param('currency', new ZodValidationPipe(currencySchema))
    currency: string,
  ) {
    return this.accountsService.getSystemSummary(currency);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.accountsService.findOneForUser(id, req.user.id);
  }

  @Get(':id/balance')
  getBalance(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.accountsService.getBalanceForUser(id, req.user.id);
  }

  @Post(':id/transfer')
  @HttpCode(HttpStatus.OK)
  async transfer(
    @Param('id', ParseUUIDPipe) id: string,
    @IdempotencyKey() idempotencyKey: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(transferAccountDto.transferAccountSchema))
    body: transferAccountDto.TransferAccountDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.accountsService.transfer(
      id,
      req.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }
}

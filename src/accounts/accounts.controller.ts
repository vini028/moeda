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
  UseGuards,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { currencySchema } from '../common/validation/field-schemas';
import * as createAccountDto from './dto/create-account.dto';
import * as balanceOperationDto from './dto/balance-operation.dto';
import * as transferAccountDto from './dto/transfer-account.dto';

interface AuthenticatedRequest {
  user: { id: string; email?: string };
}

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

  @Post(':id/credit')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  credit(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(balanceOperationDto.creditAccountSchema))
    body: balanceOperationDto.CreditAccountDto,
  ) {
    return this.accountsService.credit(id, req.user.id, body);
  }

  @Post(':id/debit')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  debit(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(balanceOperationDto.debitAccountSchema))
    body: balanceOperationDto.DebitAccountDto,
  ) {
    return this.accountsService.debit(id, req.user.id, body);
  }

  @Post(':id/transfer')
  @HttpCode(HttpStatus.OK)
  transfer(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(transferAccountDto.transferAccountSchema))
    body: transferAccountDto.TransferAccountDto,
  ) {
    return this.accountsService.transfer(id, req.user.id, body);
  }

  @Post(':id/hold')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  hold(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(balanceOperationDto.holdAccountSchema))
    body: balanceOperationDto.DebitAccountDto,
  ) {
    return this.accountsService.hold(id, req.user.id, body);
  }

  @Post(':id/release')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  release(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(balanceOperationDto.holdAccountSchema))
    body: balanceOperationDto.DebitAccountDto,
  ) {
    return this.accountsService.release(id, req.user.id, body);
  }

  @Post(':id/capture')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  capture(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(balanceOperationDto.holdAccountSchema))
    body: balanceOperationDto.DebitAccountDto,
  ) {
    return this.accountsService.capture(id, req.user.id, body);
  }
}

// src/accounts/accounts.controller.ts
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
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import * as createAccountDto from './dto/create-account.dto';

interface AuthenticatedRequest {
  user: { id: string; email?: string };
}

@Controller('accounts')
@UseGuards(JwtAuthGuard)
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createAccountDto.createAccountSchema)) body: createAccountDto.CreateAccountDto,
  ) {
    return this.accountsService.create(req.user.id, body);
  }

  @Get()
  findMine(@Req() req: AuthenticatedRequest) {
    return this.accountsService.findMine(req.user.id);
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
}
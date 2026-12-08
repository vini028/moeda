import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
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
import { issuanceSchema } from './dto/issuance.dto';
import type { IssuanceDto } from './dto/issuance.dto';
import { IssuanceService } from './issuance.service';

@Controller('issuance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class IssuanceController {
  constructor(private readonly issuanceService: IssuanceService) {}

  @Post('mint')
  @HttpCode(HttpStatus.OK)
  async mint(
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(issuanceSchema)) body: IssuanceDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.issuanceService.mint(
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }

  @Post('burn')
  @HttpCode(HttpStatus.OK)
  async burn(
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodValidationPipe(issuanceSchema)) body: IssuanceDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.issuanceService.burn(
      request.user.id,
      idempotencyKey,
      body,
    );
    return sendIdempotent(response, result);
  }
}

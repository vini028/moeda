import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import * as registerDto from './dto/register.dto';
import * as loginDto from './dto/login.dto';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';

interface AuthenticatedAdminRequest {
  user: {
    id: string;
    email?: string;
    role?: 'admin' | 'client';
    status?: string;
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  register(
    @Body(new ZodValidationPipe(registerDto.registerSchema))
    body: registerDto.RegisterDto,
  ) {
    return this.authService.register(body);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  login(
    @Body(new ZodValidationPipe(loginDto.loginSchema))
    body: loginDto.LoginDto,
  ) {
    return this.authService.login(body);
  }

  @Get('verify-admin')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async verifyAdmin(@Req() req: AuthenticatedAdminRequest) {
    await this.authService.assertAdmin(req.user.id);
    return { ok: true, role: 'admin' };
  }
}

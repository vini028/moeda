import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';

/**
 * Lightweight probe used only by Nginx's `auth_request`. It avoids reusing a
 * business route (which would run pagination/queries and consume the app's rate
 * limit twice). The external `/internal/` prefix is blocked at the edge.
 */
@Controller('internal/auth')
export class InternalAuthController {
  @Get('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @SkipThrottle()
  @HttpCode(HttpStatus.NO_CONTENT)
  admin(): void {
    // 204 No Content on success; guards produce 401/403.
  }
}

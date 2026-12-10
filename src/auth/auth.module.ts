import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { InternalAuthController } from './internal-auth.controller';
import { AuthService } from './auth.service';
import { UsersModule } from '../users/users.module';
import { JwtConfigModule } from '../guard/jwt-config.module';

@Module({
  imports: [UsersModule, JwtConfigModule],
  controllers: [AuthController, InternalAuthController],
  providers: [AuthService],
})
export class AuthModule {}

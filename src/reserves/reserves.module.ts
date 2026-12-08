import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { UsersModule } from '../users/users.module';
import { ReservesController } from './reserves.controller';
import { ReservesService } from './reserves.service';
import { ReservesRepository } from './repository/reserves.repository';

@Module({
  imports: [AccountsModule, IdempotencyModule, UsersModule, JwtConfigModule],
  controllers: [ReservesController],
  providers: [ReservesRepository, ReservesService, JwtAuthGuard, RolesGuard],
  exports: [ReservesRepository, ReservesService],
})
export class ReservesModule {}

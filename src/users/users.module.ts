// src/users/users.module.ts
import { Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UsersRepository } from './repository/users.repository';
import { AdminSeedService } from './admin-seed.service';
import { UserDeletionScheduler } from './user-deletion.scheduler';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';

@Module({
  imports: [DrizzleModule, JwtConfigModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    UsersRepository,
    AdminSeedService,
    UserDeletionScheduler,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [UsersRepository],
})
export class UsersModule {}

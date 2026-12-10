// src/users/users.module.ts
import { Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UsersRepository } from './repository/users.repository';
import { AdminSeedService } from './admin-seed.service';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [DrizzleModule, JwtConfigModule, OutboxModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    UsersRepository,
    AdminSeedService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [UsersRepository, UsersService],
})
export class UsersModule {}

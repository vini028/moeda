import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { UsersModule } from '../users/users.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationsRepository } from './repository/notifications.repository';

@Module({
  imports: [UsersModule, JwtConfigModule],
  controllers: [NotificationsController],
  providers: [NotificationsRepository, NotificationsService, JwtAuthGuard],
  exports: [NotificationsRepository, NotificationsService],
})
export class NotificationsModule {}

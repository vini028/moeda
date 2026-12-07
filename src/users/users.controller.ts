import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard, AuthRequestUser } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import * as updateUserDto from './dto/update-user.dto';
import * as listUsersDto from './dto/list-users.dto';
import * as requestDeletionDto from './dto/request-deletion.dto';

interface AuthenticatedRequest {
  user: AuthRequestUser;
}

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles('admin')
  findAll(
    @Query(new ZodValidationPipe(listUsersDto.listUsersSchema))
    query: listUsersDto.ListUsersDto,
  ) {
    return this.usersService.findAll(query);
  }

  @Get('me')
  findMe(@Req() req: AuthenticatedRequest) {
    return this.usersService.findMe(req.user);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(updateUserDto.updateUserSchema))
    body: updateUserDto.UpdateUserDto,
  ) {
    return this.usersService.update(req.user, id, body);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.usersService.findOne(req.user, id);
  }

  @Post('me/deletion')
  @HttpCode(HttpStatus.OK)
  requestDeletion(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(requestDeletionDto.requestDeletionSchema))
    body: requestDeletionDto.RequestDeletionDto,
  ) {
    return this.usersService.requestDeletion(req.user, body);
  }
}

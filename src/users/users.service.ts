import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import {
  UpdateUserRecordInput,
  UsersRepository,
} from './repository/users.repository';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  findAll() {
    return this.usersRepository.findAll();
  }

  async findOne(id: string) {
    const user = await this.usersRepository.findById(id);
    if (!user) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }
    return user;
  }

  async create(data: CreateUserDto) {
    const passwordHash = await bcrypt.hash(data.password, 10);

    try {
      return await this.usersRepository.create({
        name: data.name,
        email: data.email,
        passwordHash,
      });
    } catch (err: unknown) {
      this.handlePgConflict(err);
      throw err;
    }
  }

  async update(id: string, data: UpdateUserDto) {
    const payload: UpdateUserRecordInput = {};

    if (data.name !== undefined) {
      payload.name = data.name;
    }
    if (data.email !== undefined) {
      payload.email = data.email;
    }
    if (data.password !== undefined) {
      payload.passwordHash = await bcrypt.hash(data.password, 10);
    }

    try {
      const updated = await this.usersRepository.update(id, payload);
      if (!updated) {
        throw new NotFoundException(`Usuário ${id} não encontrado`);
      }
      return updated;
    } catch (err: unknown) {
      this.handlePgConflict(err);
      throw err;
    }
  }

  async remove(id: string) {
    const deleted = await this.usersRepository.remove(id);
    if (!deleted) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }
    return { deleted: true, id: deleted.id };
  }

  private handlePgConflict(err: unknown): void {
    const pgErr = err as { code?: string; cause?: { code?: string } };
    if (pgErr?.code === '23505' || pgErr?.cause?.code === '23505') {
      throw new ConflictException('E-mail já cadastrado');
    }
  }
}
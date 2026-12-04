import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersRepository } from '../users/repository/users.repository';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly jwtService: JwtService,
  ) {}

  async register(data: RegisterDto) {
    const passwordHash = await bcrypt.hash(data.password, 10);

    try {
      const created = await this.usersRepository.create({
        name: data.name,
        email: data.email,
        passwordHash,
      });

      const accessToken = await this.signToken(created.id, created.email);
      return { user: created, accessToken };
    } catch (err: unknown) {
      const pgErr = err as { code?: string; cause?: { code?: string } };
      if (pgErr?.code === '23505' || pgErr?.cause?.code === '23505') {
        throw new ConflictException('E-mail já cadastrado');
      }
      throw err;
    }
  }

  async login(data: LoginDto) {
    const user = await this.usersRepository.findByEmailWithHash(data.email);

    if (!user) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const isValid = await bcrypt.compare(data.password, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const accessToken = await this.signToken(user.id, user.email);
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt,
      },
      accessToken,
    };
  }

  private signToken(userId: string, email: string) {
    return this.jwtService.signAsync({ sub: userId, email });
  }
}
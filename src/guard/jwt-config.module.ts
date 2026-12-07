import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { requireEnv } from '../config/env.util';

/**
 * Single place that configures the JWT signer/verifier. Reading JWT_SECRET in
 * a factory (instead of at module decoration time) guarantees the secret is
 * validated when Nest boots and that the process fails fast when it is absent.
 */
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: requireEnv('JWT_SECRET'),
        signOptions: { expiresIn: '1d' },
      }),
    }),
  ],
  exports: [JwtModule],
})
export class JwtConfigModule {}

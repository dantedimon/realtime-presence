import { Global, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_CLIENT } from './redis.constants';

/**
 * Provides a single shared ioredis client for presence state.
 * The Socket.io Redis adapter uses its own dedicated pub/sub pair
 * (see RedisIoAdapter) so that slow pub/sub traffic never blocks
 * regular command traffic.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(config.get<string>('redisUrl') as string, {
          maxRetriesPerRequest: 3,
          enableReadyCheck: true,
        }),
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    // ioredis clients are closed by Nest's DI teardown; nothing extra required here.
  }
}

export interface AppConfig {
  port: number;
  redisUrl: string;
  presenceTtlMs: number;
  heartbeatIntervalMs: number;
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  presenceTtlMs: parseInt(process.env.PRESENCE_TTL_MS ?? '30000', 10),
  heartbeatIntervalMs: parseInt(process.env.HEARTBEAT_INTERVAL_MS ?? '10000', 10),
});

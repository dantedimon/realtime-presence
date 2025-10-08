import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.constants';

/**
 * Redis-backed presence state, shared across every horizontally-scaled
 * instance of the service. State is modelled with three key families:
 *
 *   presence:user:{userId}:conns  -> SET of live socket ids for a user
 *   presence:user:{userId}:rooms  -> SET of rooms the user has joined
 *   presence:room:{room}          -> SET of userIds currently in a room
 *
 * A user is "online" while they hold at least one connection. The
 * connection set carries a TTL that is refreshed by client heartbeats,
 * so a crashed instance's ghost connections expire automatically.
 */
@Injectable()
export class PresenceService {
  private readonly ttlMs: number;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.ttlMs = config.get<number>('presenceTtlMs') ?? 30_000;
  }

  private connKey(userId: string): string {
    return `presence:user:${userId}:conns`;
  }

  private userRoomsKey(userId: string): string {
    return `presence:user:${userId}:rooms`;
  }

  private roomKey(room: string): string {
    return `presence:room:${room}`;
  }

  /** Register a new socket connection for a user and (re)arm its TTL. */
  async registerConnection(userId: string, socketId: string): Promise<void> {
    await this.redis.sadd(this.connKey(userId), socketId);
    await this.redis.pexpire(this.connKey(userId), this.ttlMs);
  }

  /** Refresh the online TTL for a user (called on client heartbeat). */
  async heartbeat(userId: string): Promise<void> {
    await this.redis.pexpire(this.connKey(userId), this.ttlMs);
  }

  /**
   * Remove a single socket connection. If it was the user's last
   * connection, evict them from every room and return the affected
   * rooms so the caller can broadcast presence updates.
   */
  async removeConnection(userId: string, socketId: string): Promise<string[]> {
    await this.redis.srem(this.connKey(userId), socketId);
    const remaining = await this.redis.scard(this.connKey(userId));
    if (remaining > 0) {
      return [];
    }

    const rooms = await this.redis.smembers(this.userRoomsKey(userId));
    for (const room of rooms) {
      await this.redis.srem(this.roomKey(room), userId);
    }
    await this.redis.del(this.userRoomsKey(userId));
    await this.redis.del(this.connKey(userId));
    return rooms;
  }

  /** Add a user to a room. */
  async join(userId: string, room: string): Promise<void> {
    await this.redis.sadd(this.roomKey(room), userId);
    await this.redis.sadd(this.userRoomsKey(userId), room);
  }

  /** Remove a user from a room. */
  async leave(userId: string, room: string): Promise<void> {
    await this.redis.srem(this.roomKey(room), userId);
    await this.redis.srem(this.userRoomsKey(userId), room);
  }

  /** List the userIds currently present in a room. */
  async getRoomMembers(room: string): Promise<string[]> {
    return this.redis.smembers(this.roomKey(room));
  }

  /** Count the users currently present in a room. */
  async getRoomSize(room: string): Promise<number> {
    return this.redis.scard(this.roomKey(room));
  }
}

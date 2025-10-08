import { ConfigService } from '@nestjs/config';
import { PresenceService } from './presence.service';

/**
 * Minimal in-memory stand-in for the subset of ioredis commands used by
 * PresenceService. Keeps the unit tests hermetic — no Redis required in CI.
 */
class InMemoryRedis {
  private readonly sets = new Map<string, Set<string>>();

  private setFor(key: string): Set<string> {
    let set = this.sets.get(key);
    if (!set) {
      set = new Set<string>();
      this.sets.set(key, set);
    }
    return set;
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    const set = this.setFor(key);
    let added = 0;
    for (const member of members) {
      if (!set.has(member)) {
        set.add(member);
        added += 1;
      }
    }
    return added;
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    const set = this.setFor(key);
    let removed = 0;
    for (const member of members) {
      if (set.delete(member)) {
        removed += 1;
      }
    }
    return removed;
  }

  async scard(key: string): Promise<number> {
    return this.setFor(key).size;
  }

  async smembers(key: string): Promise<string[]> {
    return [...this.setFor(key)];
  }

  async del(...keys: string[]): Promise<number> {
    let deleted = 0;
    for (const key of keys) {
      if (this.sets.delete(key)) {
        deleted += 1;
      }
    }
    return deleted;
  }

  async pexpire(): Promise<number> {
    return 1;
  }
}

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    const redis = new InMemoryRedis();
    const config = { get: () => 30_000 } as unknown as ConfigService;
    service = new PresenceService(redis as never, config);
  });

  it('tracks a connection and room membership', async () => {
    await service.registerConnection('u1', 's1');
    await service.join('u1', 'room-a');

    expect(await service.getRoomMembers('room-a')).toEqual(['u1']);
    expect(await service.getRoomSize('room-a')).toBe(1);
  });

  it('keeps a user online while any connection remains', async () => {
    await service.registerConnection('u1', 's1');
    await service.registerConnection('u1', 's2');
    await service.join('u1', 'room-a');

    const leftRooms = await service.removeConnection('u1', 's1');

    expect(leftRooms).toEqual([]);
    expect(await service.getRoomSize('room-a')).toBe(1);
  });

  it('evicts a user from every room when the last connection drops', async () => {
    await service.registerConnection('u1', 's1');
    await service.join('u1', 'room-a');
    await service.join('u1', 'room-b');

    const leftRooms = await service.removeConnection('u1', 's1');

    expect(leftRooms.sort()).toEqual(['room-a', 'room-b']);
    expect(await service.getRoomSize('room-a')).toBe(0);
    expect(await service.getRoomSize('room-b')).toBe(0);
  });

  it('supports multiple users in the same room', async () => {
    await service.registerConnection('u1', 's1');
    await service.registerConnection('u2', 's2');
    await service.join('u1', 'room-a');
    await service.join('u2', 'room-a');

    expect((await service.getRoomMembers('room-a')).sort()).toEqual(['u1', 'u2']);
    expect(await service.getRoomSize('room-a')).toBe(2);
  });

  it('is idempotent when a user joins the same room twice', async () => {
    await service.registerConnection('u1', 's1');
    await service.join('u1', 'room-a');
    await service.join('u1', 'room-a');

    expect(await service.getRoomSize('room-a')).toBe(1);
  });
});

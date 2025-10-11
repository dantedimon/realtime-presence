# realtime-presence

> Horizontally-scalable real-time **presence & messaging engine** built on NestJS, Socket.io and Redis.

[![CI](https://github.com/dantedimon/realtime-presence/actions/workflows/ci.yml/badge.svg)](https://github.com/dantedimon/realtime-presence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
![Node](https://img.shields.io/badge/node-20.x-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)

`realtime-presence` answers a deceptively hard question for any live product — *"who is online, in which room, right now?"* — in a way that survives horizontal scaling. Multiple stateless instances share presence state in Redis and fan broadcasts out to every node via the Socket.io Redis adapter, so a client connected to instance **A** still sees events emitted from instance **B**.

It is a distilled, open-source version of the real-time layers I built for a medical-test monitoring platform and a conference product with tens of thousands of concurrent attendees.

---

## Why it exists (the hard parts)

- **Presence that survives crashes.** Online state is a Redis set with a TTL that client heartbeats refresh. If an instance dies, its ghost connections expire on their own — no manual cleanup, no stuck "online" users.
- **Multi-connection users.** A user with three tabs is online until the *last* tab disconnects. Connections are reference-counted per user.
- **Cross-instance broadcast.** The Redis adapter means `server.to(room).emit(...)` reaches clients on every node, so you scale out by simply adding instances.
- **Back-pressure & delivery.** Message sends are acknowledged only after the broadcast is handed to the adapter (at-least-once), which is the semantics discussed in [Design decisions](#design-decisions).

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    C1["Client A\n(socket.io)"]
    C2["Client B\n(socket.io)"]
  end

  subgraph Instances["Stateless app instances"]
    A1["realtime-presence #1\nNestJS + Socket.io"]
    A2["realtime-presence #2\nNestJS + Socket.io"]
  end

  R[("Redis\npresence state +\npub/sub adapter")]

  C1 -- "sticky WS" --> A1
  C2 -- "sticky WS" --> A2
  A1 <--> R
  A2 <--> R
  A1 -. "broadcast via adapter" .-> A2
```

**State model in Redis**

| Key | Type | Purpose |
|---|---|---|
| `presence:user:{userId}:conns` | SET (TTL) | live socket ids for a user; TTL refreshed by heartbeat |
| `presence:user:{userId}:rooms` | SET | rooms the user has joined |
| `presence:room:{room}` | SET | userIds currently present in a room |

---

## Event protocol

Clients authenticate by sending a `userId` in the Socket.io handshake (`auth.userId`). Sockets without one are rejected.

| Event (client → server) | Payload | Ack |
|---|---|---|
| `presence:join` | `{ room }` | `{ room, members }` |
| `presence:leave` | `{ room }` | `{ room }` |
| `presence:heartbeat` | — | `{ ok: true }` |
| `message:send` | `{ room, body }` | `{ delivered: true }` |

| Event (server → client) | Payload |
|---|---|
| `presence:update` | `{ room, members, count }` |
| `message:new` | `{ from, room, body, ts }` |

**Minimal client**

```ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', { auth: { userId: 'alice' } });

socket.on('connect', () => socket.emit('presence:join', { room: 'lobby' }));
socket.on('presence:update', (p) => console.log('room now has', p.count, 'users'));
socket.on('message:new', (m) => console.log(`${m.from}: ${m.body}`));

setInterval(() => socket.emit('presence:heartbeat'), 10_000);
```

---

## Quickstart

```bash
# 1. Run Redis + the app
docker compose up --build

# ...or scale out to see cross-instance broadcast
docker compose up --build --scale app=3

# 2. Local dev (needs a Redis on :6379)
cp .env.example .env
npm install
npm run start:dev

# 3. Health check
curl http://localhost:3000/health
```

---

## Load testing

A Socket.io load generator lives in [`load/loadtest.js`](./load/loadtest.js). It spawns N clients across R rooms, sends periodic messages, and reports round-trip latency percentiles.

```bash
CLIENTS=1000 ROOMS=50 DURATION_MS=30000 npm run loadtest
```

```
=== Load test summary ===
Clients connected: 1000/1000
Messages sent:     14980
Echoes received:   14980
Latency p50:       6 ms
Latency p95:       21 ms
Latency p99:       38 ms
```

> Numbers above are illustrative of a single-node local run; reproduce and update with your own hardware.

---

## Design decisions

- **Reference-counted presence over a single "online" flag.** Real users open multiple tabs. Counting connections per user is the only way to avoid flapping "offline" events when one tab closes.
- **TTL + heartbeat over explicit disconnect tracking.** Networks and processes fail without a clean `disconnect`. A TTL that heartbeats refresh makes crash recovery automatic instead of relying on a cleanup job.
- **Dedicated Redis client for the adapter.** Pub/sub traffic is kept on its own connection pair so a burst of broadcasts never head-of-line-blocks ordinary presence commands.
- **At-least-once, not exactly-once.** The `message:send` ack fires once the broadcast is accepted by the adapter. Exactly-once would require per-message dedup keys and consumer offsets — deliberately out of scope for a presence layer; that belongs in a durable log (Kafka) if you need it.
- **Sticky sessions at the edge, statelessness in the app.** Socket.io's long-lived transport needs sticky routing, but the app holds no per-user state locally — all shared state is in Redis — so any instance can serve any request.

## Tech stack

NestJS · Socket.io · `@socket.io/redis-adapter` · ioredis · TypeScript · Jest · Docker · GitHub Actions

## License

[MIT](./LICENSE) © Dmytro Gaiduk

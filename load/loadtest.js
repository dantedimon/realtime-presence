/*
 * Load generator for realtime-presence.
 *
 * Spawns N Socket.io clients, spreads them across a number of rooms, and
 * has each client send periodic messages. It measures message round-trip
 * latency (send -> broadcast received back) and prints a summary.
 *
 * Usage:
 *   CLIENTS=1000 ROOMS=50 DURATION_MS=30000 npm run loadtest
 */
const { io } = require('socket.io-client');

const URL = process.env.TARGET_URL || 'http://localhost:3000';
const CLIENTS = parseInt(process.env.CLIENTS || '500', 10);
const ROOMS = parseInt(process.env.ROOMS || '20', 10);
const DURATION_MS = parseInt(process.env.DURATION_MS || '30000', 10);
const SEND_INTERVAL_MS = parseInt(process.env.SEND_INTERVAL_MS || '2000', 10);

const latencies = [];
let connected = 0;
let sent = 0;
let received = 0;
const sockets = [];

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function spawnClient(index) {
  const userId = `load-user-${index}`;
  const room = `room-${index % ROOMS}`;
  const socket = io(URL, { auth: { userId }, transports: ['websocket'] });
  sockets.push(socket);

  socket.on('connect', () => {
    connected += 1;
    socket.emit('presence:join', { room });
  });

  socket.on('message:new', (msg) => {
    if (msg.from === userId && typeof msg.body === 'string' && msg.body.startsWith('t:')) {
      const sentAt = Number(msg.body.slice(2));
      latencies.push(Date.now() - sentAt);
      received += 1;
    }
  });

  const timer = setInterval(() => {
    socket.emit('message:send', { room, body: `t:${Date.now()}` });
    sent += 1;
  }, SEND_INTERVAL_MS);
  socket.data = { timer };
}

console.log(`Spawning ${CLIENTS} clients against ${URL} across ${ROOMS} rooms...`);
for (let i = 0; i < CLIENTS; i += 1) {
  // Stagger connections slightly to avoid a thundering herd.
  setTimeout(() => spawnClient(i), Math.floor((i / CLIENTS) * 2000));
}

setTimeout(() => {
  for (const socket of sockets) {
    if (socket.data?.timer) clearInterval(socket.data.timer);
    socket.close();
  }

  console.log('\n=== Load test summary ===');
  console.log(`Target:            ${URL}`);
  console.log(`Clients connected: ${connected}/${CLIENTS}`);
  console.log(`Messages sent:     ${sent}`);
  console.log(`Echoes received:   ${received}`);
  console.log(`Latency p50:       ${percentile(latencies, 50)} ms`);
  console.log(`Latency p95:       ${percentile(latencies, 95)} ms`);
  console.log(`Latency p99:       ${percentile(latencies, 99)} ms`);
  process.exit(0);
}, DURATION_MS);

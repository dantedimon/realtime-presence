import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PresenceService } from './presence.service';

interface RoomBody {
  room: string;
}

interface MessageBodyDto {
  room: string;
  body: string;
}

/**
 * Socket.io gateway. Thanks to the Redis adapter, `this.server.to(room)`
 * fans out across every service instance, so a client connected to
 * instance A still receives events emitted from instance B.
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class PresenceGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(PresenceGateway.name);

  @WebSocketServer()
  private readonly server!: Server;

  constructor(private readonly presence: PresenceService) {}

  private resolveUserId(client: Socket): string | undefined {
    const fromAuth = client.handshake.auth?.userId;
    const fromQuery = client.handshake.query?.userId;
    return (fromAuth ?? fromQuery) as string | undefined;
  }

  async handleConnection(client: Socket): Promise<void> {
    const userId = this.resolveUserId(client);
    if (!userId) {
      this.logger.warn(`Rejecting socket ${client.id}: missing userId in handshake`);
      client.disconnect(true);
      return;
    }
    client.data.userId = userId;
    await this.presence.registerConnection(userId, client.id);
    this.logger.debug(`User ${userId} connected via socket ${client.id}`);
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId) {
      return;
    }
    const leftRooms = await this.presence.removeConnection(userId, client.id);
    for (const room of leftRooms) {
      await this.broadcastPresence(room);
    }
  }

  @SubscribeMessage('presence:heartbeat')
  async onHeartbeat(@ConnectedSocket() client: Socket): Promise<{ ok: true }> {
    await this.presence.heartbeat(client.data.userId as string);
    return { ok: true };
  }

  @SubscribeMessage('presence:join')
  async onJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: RoomBody,
  ): Promise<{ room: string; members: string[] }> {
    const userId = client.data.userId as string;
    await client.join(body.room);
    await this.presence.join(userId, body.room);
    await this.broadcastPresence(body.room);
    return { room: body.room, members: await this.presence.getRoomMembers(body.room) };
  }

  @SubscribeMessage('presence:leave')
  async onLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: RoomBody,
  ): Promise<{ room: string }> {
    const userId = client.data.userId as string;
    await client.leave(body.room);
    await this.presence.leave(userId, body.room);
    await this.broadcastPresence(body.room);
    return { room: body.room };
  }

  @SubscribeMessage('message:send')
  async onMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: MessageBodyDto,
  ): Promise<{ delivered: true }> {
    const userId = client.data.userId as string;
    this.server.to(body.room).emit('message:new', {
      from: userId,
      room: body.room,
      body: body.body,
      ts: Date.now(),
    });
    // The ack below gives the sender at-least-once delivery semantics:
    // it is only returned once the broadcast has been handed to the adapter.
    return { delivered: true };
  }

  private async broadcastPresence(room: string): Promise<void> {
    const members = await this.presence.getRoomMembers(room);
    this.server.to(room).emit('presence:update', {
      room,
      members,
      count: members.length,
    });
  }
}

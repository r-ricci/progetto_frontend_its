import { WebSocket, WebSocketServer } from "ws";
import type { IncomingMessage, Server } from "node:http";
import { verifyAccessToken, type TokenConfig } from "../auth/tokens.js";

interface ChangeEvent {
  type: "changed";
  resource: string;
  id?: string;
  revision?: number;
}

export class RealtimeHub {
  private readonly server: WebSocketServer;
  private readonly sockets = new Set<WebSocket>();

  constructor(httpServer: Server, tokenConfig: TokenConfig, allowedOrigin: string) {
    this.server = new WebSocketServer({ noServer: true, maxPayload: 1024 });
    httpServer.on("upgrade", (request, socket, head) => {
      if (new URL(request.url ?? "/", "http://localhost").pathname !== "/api/v1/events") {
        socket.destroy();
        return;
      }
      if (request.headers.origin && request.headers.origin !== allowedOrigin) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const token = this.getToken(request);
      if (!token) {
        socket.destroy();
        return;
      }
      try {
        verifyAccessToken(token, tokenConfig);
      } catch {
        socket.destroy();
        return;
      }
      this.server.handleUpgrade(request, socket, head, (webSocket) => {
        this.server.emit("connection", webSocket, request);
      });
    });
    this.server.on("connection", (webSocket) => {
      this.sockets.add(webSocket);
      webSocket.on("close", () => this.sockets.delete(webSocket));
      webSocket.on("error", () => this.sockets.delete(webSocket));
      webSocket.on("message", (payload) => {
        if (payload.toString() !== "ping") webSocket.close(1008, "Client messages are not supported.");
        else if (webSocket.readyState === WebSocket.OPEN) webSocket.send("pong");
      });
    });
  }

  broadcast(event: ChangeEvent): void {
    const payload = JSON.stringify(event);
    for (const socket of this.sockets) {
      if (socket.readyState === WebSocket.OPEN) socket.send(payload);
    }
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.close(1001, "Server is shutting down.");
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  private getToken(request: IncomingMessage): string | null {
    const protocols = request.headers["sec-websocket-protocol"]?.split(",").map((value) => value.trim()) ?? [];
    if (protocols[0] !== "admin-events" || !protocols[1]) return null;
    return protocols[1];
  }
}

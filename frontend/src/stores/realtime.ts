import { onScopeDispose, ref } from "vue";
import { defineStore } from "pinia";
import { getAccessToken } from "../services/token-storage";
import { webSocketUrl } from "../services/api";
import type { ChangeEvent } from "../types";

type ConnectionState = "disconnected" | "connecting" | "connected";

export const useRealtimeStore = defineStore("realtime", () => {
  const state = ref<ConnectionState>("disconnected");
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let retryAttempt = 0;
  let stopped = true;

  function clearTimers(): void {
    if (retryTimer) clearTimeout(retryTimer);
    if (pingTimer) clearInterval(pingTimer);
    retryTimer = null;
    pingTimer = null;
  }

  function connect(): void {
    const token = getAccessToken();
    if (stopped || !token) {
      state.value = "disconnected";
      return;
    }
    state.value = "connecting";
    const activeSocket = new WebSocket(webSocketUrl(), ["admin-events", token]);
    socket = activeSocket;
    activeSocket.addEventListener("open", () => {
      if (socket !== activeSocket) return;
      state.value = "connected";
      retryAttempt = 0;
      pingTimer = setInterval(() => {
        if (activeSocket.readyState === WebSocket.OPEN) activeSocket.send("ping");
      }, 25_000);
    });
    activeSocket.addEventListener("message", (event) => {
      if (event.data === "pong") return;
      try {
        const change = JSON.parse(String(event.data)) as ChangeEvent;
        if (change.type === "changed" && typeof change.resource === "string") {
          window.dispatchEvent(new CustomEvent<ChangeEvent>("app:changed", { detail: change }));
        }
      } catch {
        window.dispatchEvent(new CustomEvent("app:connection-warning"));
      }
    });
    activeSocket.addEventListener("close", () => {
      if (socket !== activeSocket) return;
      clearTimers();
      socket = null;
      state.value = "disconnected";
      if (stopped) return;
      const delay = Math.min(1000 * (2 ** retryAttempt), 15_000);
      retryAttempt += 1;
      retryTimer = setTimeout(connect, delay);
    });
    activeSocket.addEventListener("error", () => {
      if (activeSocket.readyState !== WebSocket.CLOSED) activeSocket.close();
    });
  }

  function start(): void {
    if (!stopped) return;
    stopped = false;
    retryAttempt = 0;
    connect();
  }

  function stop(): void {
    stopped = true;
    clearTimers();
    socket?.close();
    socket = null;
    state.value = "disconnected";
  }

  onScopeDispose(stop);
  return { state, start, stop };
});

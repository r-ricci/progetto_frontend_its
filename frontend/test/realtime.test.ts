import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { saveTokens } from "../src/services/token-storage";
import { useRealtimeStore } from "../src/stores/realtime";

class MockWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  readonly send = vi.fn();

  constructor(readonly url: string, readonly protocols: string[]) {
    super();
    MockWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  message(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  remoteClose(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.dispatchEvent(new Event("close"));
  }

  close(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.dispatchEvent(new Event("close"));
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  MockWebSocket.instances = [];
});

it("authenticates, publishes changes, and reconnects with a bounded delay", () => {
  vi.useFakeTimers();
  saveTokens({ accessToken: "access.jwt.token", refreshToken: "refresh.jwt.token" });
  vi.stubGlobal("WebSocket", MockWebSocket);
  const store = useRealtimeStore(createPinia());
  const changed = vi.fn();
  window.addEventListener("app:changed", changed);

  store.start();
  const firstSocket = MockWebSocket.instances[0]!;
  expect(firstSocket.protocols).toEqual(["admin-events", "access.jwt.token"]);
  firstSocket.open();
  expect(store.state).toBe("connected");
  firstSocket.message(JSON.stringify({ type: "changed", resource: "students", id: "student-1" }));
  expect(changed).toHaveBeenCalledOnce();

  firstSocket.remoteClose();
  expect(store.state).toBe("disconnected");
  vi.advanceTimersByTime(1000);
  expect(MockWebSocket.instances).toHaveLength(2);
  expect(store.state).toBe("connecting");

  store.stop();
  window.removeEventListener("app:changed", changed);
});

import { createPinia } from "pinia";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import LoginView from "../src/views/LoginView.vue";
import { useAuthStore } from "../src/stores/auth";

function tokenWithExpiry(expiresAt: number): string {
  const payload = btoa(JSON.stringify({ exp: Math.floor(expiresAt / 1000) }));
  return `header.${payload}.signature`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("submits administrator credentials and enters the timetable", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({
    account: { id: "admin-1", username: "segreteria" },
    tokens: {
      accessToken: tokenWithExpiry(Date.now() + 10 * 60_000),
      refreshToken: "refresh-token",
    },
  }));
  vi.stubGlobal("fetch", fetchMock);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", component: LoginView },
      { path: "/app/orario", component: { template: "<main>Orario</main>" } },
    ],
  });
  const pinia = createPinia();
  await router.push("/login");
  await router.isReady();
  const wrapper = mount(LoginView, { global: { plugins: [pinia, router] } });

  await wrapper.get('input[autocomplete="username"]').setValue("segreteria");
  await wrapper.get('input[autocomplete="current-password"]').setValue("password-segreta");
  await wrapper.get("form").trigger("submit");
  await flushPromises();
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe("/app/orario"));

  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
    username: "segreteria",
    password: "password-segreta",
  });
  expect(localStorage.getItem("music-school.access-token")).toBeTruthy();

  wrapper.unmount();
  const auth = useAuthStore(pinia);
  auth.$dispose();
});

import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

const apiTarget = process.env.VITE_DEV_API_TARGET ?? "http://127.0.0.1:3000";

export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: "dist/frontend",
    emptyOutDir: false,
  },
  server: {
    proxy: {
      "/api": { target: apiTarget, changeOrigin: true, ws: true },
      "/health": { target: apiTarget, changeOrigin: true },
    },
  },
  test: {
    include: ["frontend/test/**/*.test.ts"],
    environment: "jsdom",
    clearMocks: true,
    restoreMocks: true,
  },
});

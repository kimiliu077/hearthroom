import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { environment: "jsdom", globals: true, include: ["app/**/*.test.tsx"] },
  resolve: { alias: { "@": new URL(".", import.meta.url).pathname } },
});

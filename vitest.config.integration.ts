import { config } from "dotenv";
import { defineConfig } from "vitest/config";

config({ path: ".env.test.local", override: false });

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    globals: true,
    root: "./",
    include: ["**/*.integration.spec.ts"],
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // tree-sitter native parsers crash in worker threads; use child processes
    pool: "forks",
    include: ["tests/**/*.test.ts"],
  },
});

import { defineConfig } from "vitest/config";

// tsconfig keeps jsx: "preserve" for Next; tests that render components need a JSX transform.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
});

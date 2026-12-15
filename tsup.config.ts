import { defineConfig } from "tsup";

// Adapted from the course deployment guide. We only need ESM because package.json has "type": "module".
export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  bundle: true,
  splitting: false,
  sourcemap: true,
  // Prisma loads its query engine from node_modules at runtime, so it must not be bundled.
  external: ["@prisma/client", ".prisma/client"],
  // Shim require() for CommonJS dependencies inside the ESM bundle.
  banner: {
    js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
  },
});

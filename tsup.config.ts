import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    express: "src/express/express.ts",
    hono: "src/hono/hono.ts",
  },
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "es2022",
  external: ["express", "hono", "@tallypay/core"],
});

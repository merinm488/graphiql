import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    exclude: [
      "graphiql/setup-workers/vite",
      "@graphiql/react/setup-workers/vite",
    ],
  },
  worker: { format: "es" },
  build: { outDir: "../web", emptyOutDir: true },
});

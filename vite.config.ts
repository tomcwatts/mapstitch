import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "client",
  // Look for .env beside this file, not in client/.
  envDir: "..",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/v1": "http://localhost:3002",
    },
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});

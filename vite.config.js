import { defineConfig } from "vite";

// Tauri expects a fixed port and fails if it is taken
export default defineConfig({
  clearScreen: false,
  server: { port: 5310, strictPort: true },
  build: { target: "es2022" },
});

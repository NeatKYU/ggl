import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri가 띄우는 개발 서버. 포트가 바뀌면 tauri.conf.json의 devUrl도 바꾼다.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "safari15", outDir: "dist" },
});

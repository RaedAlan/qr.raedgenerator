import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const testing = process.env.SMARTQR_E2E === "1";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { license: { fileName: "licenses.md" } },
  server: {
    host: "127.0.0.1",
    port: testing ? 5174 : 5173,
    strictPort: true,
    proxy: { "/api": testing ? "http://127.0.0.1:3100" : "http://127.0.0.1:3000" },
  },
});

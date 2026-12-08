import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  // the preview host is proxied (https://<port>-<sandbox>.e2b.app), so accept that Host header
  // and allow requests coming from it instead of 127.0.0.1
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    origin: undefined,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@shared": path.resolve(__dirname, "src/shared"),
      "@data": path.resolve(__dirname, "src/data"),
      "@engine": path.resolve(__dirname, "src/engine"),
      "@render": path.resolve(__dirname, "src/render"),
      "@ui": path.resolve(__dirname, "src/ui"),
      "@app": path.resolve(__dirname, "src/app"),
    },
  },
});

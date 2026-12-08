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

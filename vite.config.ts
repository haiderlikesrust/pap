import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const target = `http://localhost:${process.env.PORT ?? 8787}`;
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": target, "/ws": { target, ws: true } } },
  build: { chunkSizeWarningLimit: 700, rolldownOptions: { input: ["index.html", "soon.html"] } },
});

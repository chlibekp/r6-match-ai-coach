import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
          if (/node_modules\/(three|three-stdlib|@react-three)\//.test(id)) return "three";
        },
      },
    },
  },
  server: {
    proxy: process.env.VITE_API_URL ? undefined : { "/api": "http://localhost:8787" },
  },
});

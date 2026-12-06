import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The API runs separately (server/, port 3000). Point elsewhere with API_TARGET.
    proxy: { "/api": process.env.API_TARGET || "http://localhost:3000" },
  },
});

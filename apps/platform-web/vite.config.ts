import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/platform/",
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    // Served through the existing website so marketing routes keep their URL.
    hmr: { path: "/platform/hmr" },
    proxy: {
      "/platform/api": {
        target: process.env.PLATFORM_API_URL ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/platform/, ""),
        cookiePathRewrite: {
          "/api/v1": "/platform/api/v1",
          "/api/v1/auth": "/platform/api/v1/auth",
        },
      },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});

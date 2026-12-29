import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Em desenvolvimento, /api vai para a API local: navegador, front-end e API
// ficam na mesma origem (http://localhost:5173), como os cookies __Host- e a
// checagem de Origin exigem. Em produção, o proxy reverso faz o mesmo papel.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        rewrite: (path) => path.replace(/^\/api/, ""),
        // Mantém o Origin do navegador: a API confere contra a APP_ORIGIN.
        changeOrigin: false,
      },
    },
  },
  build: {
    // Sem source maps em produção: o código-fonte não vai junto do site.
    sourcemap: false,
    target: "es2023",
  },
});

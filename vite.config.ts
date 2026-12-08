import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: {
    // Some Solana deps read `global` / `process.env`; keep the browser build safe.
    global: "globalThis",
  },
});

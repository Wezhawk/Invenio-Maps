import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const offlineAssets: Plugin = {
  name: "offline-assets",
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((file) => file !== "offline-assets.json");
    this.emitFile({
      type: "asset",
      fileName: "offline-assets.json",
      source: JSON.stringify(files),
    });
  },
};

export default defineConfig({
  plugins: [react(), offlineAssets],
  base: "./",
});

import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    {
      name: "copy-legacy-scripts",
      apply: "build",
      async generateBundle() {
        for (const fileName of ["script.js"]) {
          this.emitFile({
            type: "asset",
            fileName,
            source: await readFile(resolve(import.meta.dirname, fileName))
          });
        }
      }
    }
  ],
  build: {
    rollupOptions: {
      input: {
        home: resolve(import.meta.dirname, "index.html"),
        pricing: resolve(import.meta.dirname, "price.html"),
        booking: resolve(import.meta.dirname, "book.html"),
        payment: resolve(import.meta.dirname, "payment.html"),
        confirmation: resolve(import.meta.dirname, "thankyou.html"),
        invoice: resolve(import.meta.dirname, "invoice.html"),
        admin: resolve(import.meta.dirname, "admin.html")
      }
    }
  }
});

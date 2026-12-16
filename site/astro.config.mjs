// @ts-check
import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: "https://getoutpost.dev",
  // Astro 7 defaults to "jsx", which drops the space between text and an inline
  // element that starts on the next line.
  compressHTML: true,
  vite: {
    plugins: [tailwindcss()],
  },
});

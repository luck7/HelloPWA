import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const appName = env.VITE_APP_NAME || "HelloPWA";
  const shortName = env.VITE_APP_SHORT_NAME || appName;
  const description = env.VITE_APP_DESCRIPTION || "一个可离线使用的渐进式 Web 应用";
  const themeColor = env.VITE_APP_THEME_COLOR || "#4f46e5";
  const backgroundColor = env.VITE_APP_BACKGROUND_COLOR || "#f8fafc";

  return {
    base: "/",
    server: {
      host: "0.0.0.0",
      // Allow the sandboxed preview hostname as well as local development hosts.
      allowedHosts: true,
    },
    preview: {
      host: "0.0.0.0",
      allowedHosts: true,
    },
    plugins: [
      VitePWA({
        registerType: "prompt",
        injectRegister: false,
        includeAssets: [
          "favicon.svg",
          "icons/apple-touch-icon.png",
          "icons/icon-192.png",
          "icons/icon-512.png",
          "icons/maskable-512.png",
        ],
        manifest: {
          name: appName,
          short_name: shortName,
          description,
          lang: "zh-CN",
          dir: "ltr",
          start_url: "/",
          scope: "/",
          display: "standalone",
          theme_color: themeColor,
          background_color: backgroundColor,
          categories: ["education", "utilities"],
          icons: [
            {
              src: "/icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,ico,png,svg,webmanifest}"],
          navigateFallback: "index.html",
          cleanupOutdatedCaches: true,
          clientsClaim: true,
        },
      }),
    ],
  };
});

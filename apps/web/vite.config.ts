// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vite";
import { openWebsite } from "@source-taster/website/hosting";
import { fileURLToPath } from "node:url";
import { fontNotices } from "../../packages/ui/font-assets.ts";
import { thirdPartyNotices } from "../../packages/ui/third-party-notices.ts";
import { sourceRevision } from "../../packages/ui/source-revision.ts";
import { brandHead, websitePaths } from "./brand-head.ts";
import { designPreview } from "./design-preview.ts";
import { shellCsp } from "./shell-csp.ts";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  define: {
    // #270: the commit "Source and licenses" links; fails without one.
    __SOURCE_TASTER_SOURCE_REVISION__: JSON.stringify(
      sourceRevision(process.env, import.meta.dirname),
    ),
  },
  plugins: [
    fontNotices(),
    // After fontNotices, so the generated file lists the font and UI notices.
    thirdPartyNotices({ product: "Source Taster web app" }),
    brandHead(),
    shellCsp(),
    designPreview(),
    react(),
    tailwindcss(),
    {
      name: "local-information-preview",
      // Vite is the local development surface. Production uses the gated host.
      async configureServer(server) {
        const serveInformation = await openWebsite(
          fileURLToPath(new URL("../website/dist-preview", import.meta.url)),
          "preview",
        );
        server.middlewares.use((req, res, next) => {
          if (!websitePaths.test(req.url ?? "")) return next();
          void serveInformation(
            new Request(`http://localhost${req.url}`, { method: req.method }),
          )
            .then(async (response) => {
              res.writeHead(
                response.status,
                Object.fromEntries(response.headers),
              );
              res.end(Buffer.from(await response.arrayBuffer()));
            })
            .catch(next);
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/health": {
        target: process.env.SOURCE_TASTER_API_URL ?? "http://127.0.0.1:3100",
        changeOrigin: true,
      },
      "/v2": {
        target: process.env.SOURCE_TASTER_API_URL ?? "http://127.0.0.1:3100",
        changeOrigin: true,
      },
      "/v1": {
        target: process.env.SOURCE_TASTER_API_URL ?? "http://127.0.0.1:3100",
        changeOrigin: true,
      },
    },
  },
});

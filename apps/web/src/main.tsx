import "./zod-jitless.ts";
import { CancellationLink } from "./cancellation-link.tsx";
// SPDX-License-Identifier: AGPL-3.0-or-later
import React from "react";
import { createRoot } from "react-dom/client";
import { CheckWorkspace } from "@source-taster/ui/check-workspace";
import {
  applyTheme,
  loadGuestPreferences,
  webPreferenceStorage,
} from "@source-taster/ui/preferences";
import { WebAccountWorkspace } from "@source-taster/ui/web-account-workspace";
import { setLocale } from "@source-taster/i18n/runtime";
import "./style.css";
const preferenceStorage = webPreferenceStorage();
const initial = await loadGuestPreferences(
  preferenceStorage,
  navigator.languages,
);
applyTheme(initial.preferences.theme);
void setLocale(initial.preferences.language, { reload: false });
const mode = import.meta.env.VITE_SOURCE_TASTER_MODE ?? "standalone";
if (mode !== "standalone" && mode !== "hosted")
  throw new Error("Choose standalone or hosted client mode");
const serviceUrl = import.meta.env.VITE_SOURCE_TASTER_SERVICE_URL;
// #270: served by the web host from this build's notices/ (web-shell.ts).
const sourceOffer = {
  revision: __SOURCE_TASTER_SOURCE_REVISION__,
  notices: "/notices/THIRD-PARTY-NOTICES.txt",
};
if (mode === "hosted" && !serviceUrl)
  throw new Error("Hosted client requires a service URL");
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {mode === "hosted" ? (
      <WebAccountWorkspace
        initial={initial}
        preferenceStorage={preferenceStorage}
        serviceUrl={serviceUrl!}
        siteUrl={import.meta.env.VITE_SOURCE_TASTER_WEBSITE_URL}
        brandMark="/favicon.svg"
        sourceOffer={sourceOffer}
        sensitiveActions={
          import.meta.env.VITE_SOURCE_TASTER_SENSITIVE_ACCOUNT_ACTIONS ===
          "enabled"
        }
      />
    ) : (
      <CheckWorkspace
        initial={initial}
        preferenceStorage={preferenceStorage}
        transport={{ client: "web/0.0.0" }}
        siteUrl={import.meta.env.VITE_SOURCE_TASTER_WEBSITE_URL}
        brandMark="/favicon.svg"
        sourceOffer={sourceOffer}
      />
    )}
    {mode === "hosted" && serviceUrl && (
      <CancellationLink
        serviceUrl={serviceUrl}
        language={initial.preferences.language}
      />
    )}
  </React.StrictMode>,
);

// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { readCommerceCatalog } from "@source-taster/contract-service/client";

// #431: a hosted client offers Plans and check packs only while the service's
// public commerce catalog lists something for sale. The catalog, not a
// rebuild, is the switch, so a store-reviewed extension follows it at once.

/**
 * The private web Plan page, or `undefined` when the service sells nothing.
 * Fails closed: an empty catalog, a refusal (commerce not configured, 503), a
 * network or CORS failure and an invalid body all mean no offer.
 */
export async function planUpgradeUrl(
  serviceUrl: string,
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<string | undefined> {
  const baseUrl = serviceUrl.replace(/\/$/, "");
  try {
    const catalog = await readCommerceCatalog({ baseUrl, ...options });
    return catalog.packs.length + catalog.pro.length > 0
      ? `${baseUrl}/plan`
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * {@link planUpgradeUrl} for a host's lifetime: read once per mount, never
 * polled, and `undefined` until the catalog answers. Without a `serviceUrl`
 * (standalone) nothing is read.
 */
export function usePlanUpgradeUrl(serviceUrl?: string): string | undefined {
  const [found, setFound] = useState<{ serviceUrl: string; url?: string }>();
  useEffect(() => {
    if (!serviceUrl) return;
    const controller = new AbortController();
    void planUpgradeUrl(serviceUrl, { signal: controller.signal }).then(
      (url) => {
        if (!controller.signal.aborted) setFound({ serviceUrl, url });
      },
    );
    return () => controller.abort();
  }, [serviceUrl]);
  return serviceUrl && found?.serviceUrl === serviceUrl ? found.url : undefined;
}

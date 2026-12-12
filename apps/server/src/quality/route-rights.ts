// SPDX-License-Identifier: AGPL-3.0-or-later
// Release-side reading of the shared rights records (ADR-0030 as amended by
// #480). The records and the rules live in `ops/route-rights.mjs`, which the
// deployment guard and the runtime read too.
import {
  catalogRecordingUnconfirmed,
  enabledRoutes,
  openLibraryContactValid,
  openLibraryUseUnconfirmed,
  googleBooksRefused,
  routesWithoutRights,
} from "../../ops/route-rights.mjs";

export interface RouteRightsInput {
  /** The process environment the release is built with. */
  env: Record<string, string | undefined>;
  paidPlansActive?: boolean;
  deploymentEnvironments?: readonly Record<string, string | undefined>[];
  publicRelease?: boolean;
  /** Sources of the reviewed configuration, when one is given. */
  configured?: readonly string[];
  /** Sources the replay report says it measured. */
  replayed?: readonly string[];
}

/**
 * One reason per route and place that enables a route without a rights
 * record, plus `googlebooks-with-paid-plans` while paid Plans are not
 * explicitly inactive.
 */
export function routeRightsReasons({
  env,
  paidPlansActive,
  deploymentEnvironments = [],
  publicRelease = false,
  configured = [],
  replayed = [],
}: RouteRightsInput): string[] {
  const places = [
    ["environment", enabledRoutes(env)],
    ...deploymentEnvironments.map(
      (e) => ["deployment", enabledRoutes(e)] as const,
    ),
    ["configuration", [...configured]],
    ["load-report", [...replayed]],
  ] as const;
  const reasons = places.flatMap(([place, routes]) =>
    routesWithoutRights(routes).map(
      (route) => `route-without-rights:${route}:${place}`,
    ),
  );
  const all = places.flatMap(([, routes]) => routes);
  if (googleBooksRefused(all, paidPlansActive))
    reasons.push("googlebooks-with-paid-plans");
  if (
    all.includes("googlebooks") &&
    paidPlansActive !== undefined &&
    env.SOURCE_TASTER_PAID_PLANS_ACTIVE !== undefined &&
    env.SOURCE_TASTER_PAID_PLANS_ACTIVE !== String(paidPlansActive)
  )
    reasons.push("paid-plans-status-mismatch");
  if (publicRelease) {
    const openLibraryEnvironments = deploymentEnvironments.filter((e) =>
      enabledRoutes(e).includes("openlibrary"),
    );
    if (
      all.includes("openlibrary") &&
      !(openLibraryEnvironments.length ? openLibraryEnvironments : [env]).every(
        (e) => openLibraryContactValid(e.SOURCE_TASTER_OPENLIBRARY_CONTACT),
      )
    )
      reasons.push("openlibrary-contact-unconfirmed");
    if (openLibraryUseUnconfirmed(all))
      reasons.push("openlibrary-use-unconfirmed");
    reasons.push(
      ...catalogRecordingUnconfirmed(all).map(
        (route) => `recording-permission-unconfirmed:${route}`,
      ),
    );
  }
  return reasons;
}

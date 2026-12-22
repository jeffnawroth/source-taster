// SPDX-License-Identifier: AGPL-3.0-or-later
// Release-side reading of the shared rights records (ADR-0030 as amended by
// #480). The records and the rules live in `ops/route-rights.mjs`, which the
// deployment guard and the runtime read too.
import {
  routesWithoutRecordingPermission,
  enabledRoutes,
  contactValid,
  freeLaunchRoutes,
  routesNeedingContact,
  openLibraryUseUnconfirmed,
  paidPlansDeploymentRefused,
  paidPlansRefused,
  routesWithoutRights,
} from "../../ops/route-rights.mjs";

export interface RouteRightsInput {
  /** The process environment the release is built with. */
  env: Record<string, string | undefined>;
  paidPlansActive?: boolean;
  deploymentEnvironments?: readonly Record<string, string | undefined>[];
  /** Sources of the reviewed configuration, when one is given. */
  configured?: readonly string[];
  /** Sources the replay report says it measured. */
  replayed?: readonly string[];
  /** A public release also needs the real User-Agent contact (#481, #486). */
  publicRelease?: boolean;
}

/**
 * One reason per route and place that enables a route without a rights
 * record, plus `<route>-with-paid-plans` for Google Books and the Internet
 * Archive while paid Plans are not explicitly inactive, plus `user-agent-contact-unconfirmed` when a public
 * release enables a route that asks for the contact without a real one.
 */
export function routeRightsReasons({
  env,
  paidPlansActive,
  deploymentEnvironments = [],
  publicRelease = false,
  configured = [],
  replayed = [],
}: RouteRightsInput): string[] {
  // A hosted public release runs the configuration's sources without stating
  // them in its environment (#515).
  const deployedRoutes = (environment: Record<string, string | undefined>) => [
    ...enabledRoutes(environment),
    ...(publicRelease ? configured : []),
  ];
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
  const refused = new Set([
    ...paidPlansRefused(all, paidPlansActive),
    ...deploymentEnvironments.flatMap((environment) =>
      paidPlansDeploymentRefused(
        deployedRoutes(environment),
        paidPlansActive,
        environment,
      ),
    ),
  ]);
  for (const route of freeLaunchRoutes)
    if (refused.has(route)) reasons.push(`${route}-with-paid-plans`);
  if (publicRelease) {
    // Every deployment environment that enables a matching route must carry a
    // real contact; without deployment environments, the release environment.
    const contactsValid = (
      needsContact: (routes: string[]) => boolean,
      setting: string,
    ) => {
      const enabling = deploymentEnvironments.filter((e) =>
        needsContact(deployedRoutes(e)),
      );
      return (enabling.length ? enabling : [env]).every((e) =>
        contactValid(e[setting]),
      );
    };
    if (
      all.includes("openlibrary") &&
      !contactsValid(
        (routes) => routes.includes("openlibrary"),
        "SOURCE_TASTER_OPENLIBRARY_CONTACT",
      )
    )
      reasons.push("openlibrary-contact-unconfirmed");
    // Europe PMC and arXiv identify the Operator by its contact (#481, #486).
    if (
      routesNeedingContact(all).length &&
      !contactsValid(
        (routes) => routesNeedingContact(routes).length > 0,
        "SOURCE_TASTER_USER_AGENT_CONTACT",
      )
    )
      reasons.push("user-agent-contact-unconfirmed");
    if (openLibraryUseUnconfirmed(all))
      reasons.push("openlibrary-use-unconfirmed");
    reasons.push(
      ...routesWithoutRecordingPermission(all).map(
        (route) => `recording-permission-unconfirmed:${route}`,
      ),
    );
  }
  return reasons;
}

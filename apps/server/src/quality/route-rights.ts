// SPDX-License-Identifier: AGPL-3.0-or-later
// Release-side reading of the shared rights records (ADR-0030 as amended by
// #480). The records and the rules live in `ops/route-rights.mjs`, which the
// deployment guard and the runtime read too.
import {
  contactRefused,
  enabledRoutes,
  googleBooksRefused,
  paidPlansFromEnvironment,
  routesWithoutRights,
} from "../../ops/route-rights.mjs";

export interface RouteRightsInput {
  /** The process environment the release is built with. */
  env: Record<string, string | undefined>;
  /** Sources of the reviewed configuration, when one is given. */
  configured?: readonly string[];
  /** Sources the replay report says it measured. */
  replayed?: readonly string[];
  /** A public release also needs the real User-Agent contact (#481, #486). */
  publicRelease?: boolean;
}

/**
 * One reason per route and place that enables a route without a rights
 * record, plus `googlebooks-with-paid-plans` while paid Plans are not
 * explicitly inactive, plus `user-agent-contact-unconfirmed` when a public
 * release enables a route that asks for the contact without a real one.
 */
export function routeRightsReasons({
  env,
  configured = [],
  replayed = [],
  publicRelease = false,
}: RouteRightsInput): string[] {
  const places = [
    ["environment", enabledRoutes(env)],
    ["configuration", [...configured]],
    ["load-report", [...replayed]],
  ] as const;
  const reasons = places.flatMap(([place, routes]) =>
    routesWithoutRights(routes).map(
      (route) => `route-without-rights:${route}:${place}`,
    ),
  );
  const all = places.flatMap(([, routes]) => routes);
  if (googleBooksRefused(all, paidPlansFromEnvironment(env)))
    reasons.push("googlebooks-with-paid-plans");
  if (publicRelease && contactRefused(all, env))
    reasons.push("user-agent-contact-unconfirmed");
  return reasons;
}

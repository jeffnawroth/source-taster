// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0030 boundary shared by release and runtime guards.
export const previewProfile = "public-preview" as const;

/**
 * The one place that names the routes ADR-0030 defers until their own issue
 * records the rights, key or contract. A route joins the preview by removing
 * its entry here in that issue's change, never by an environment setting.
 */
export const deferredRoutes = [
  { route: "semanticscholar", kind: "source", issue: 136 },
  { route: "openlibrary", kind: "source", issue: 138 },
  { route: "googlebooks", kind: "source", issue: 138 },
  { route: "url", kind: "source", issue: 140 },
  { route: "internetarchive", kind: "source", issue: 140 },
  { route: "openalex", kind: "source", issue: 390 },
  { route: "ai-extraction", kind: "ai", issue: 159 },
] as const;

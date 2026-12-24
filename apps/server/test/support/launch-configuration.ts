// SPDX-License-Identifier: AGPL-3.0-or-later
import type { GateConfiguration } from "../../src/quality/configuration-types.ts";

/**
 * The planned launch configuration (#485): sources and search settings. The
 * pacing is inside ADR-0007's caps, which need Crossref's polite pool and an
 * OpenAlex key (ADR-0029, note of 2026-12-22).
 */
export const launchConfiguration: GateConfiguration = {
  enabledSources: ["openalex", "openlibrary", "googlebooks"],
  searchSettings: {
    activeReferencesPerCheck: 3,
    workerConcurrency: 5,
    sources: {
      openalex: { intervalMs: 100, concurrency: 3 },
      crossref: {
        intervalMs: 125,
        searchIntervalMs: 400,
        concurrency: 3,
        searchConcurrency: 2,
      },
    },
  },
};

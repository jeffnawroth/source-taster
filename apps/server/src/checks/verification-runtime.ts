// SPDX-License-Identifier: AGPL-3.0-or-later
// Composition seam for #81 clock/abort and #96 dispatch/commit authority. This
// module supplies no cancellation, lease or hosted authorization policy itself.
import {
  createDoiVerification,
  createWebVerification,
  isWebReference,
  createBibliographicVerification,
  createTextVerification,
  defaultSearchSettings,
  defaultOpenAlexDailySearchCap,
  referenceDeadlineMs,
  type SearchSettings,
  type SourceName,
  type StructuredReference,
  isBookReference,
} from "@source-taster/core";
import { readCommerceCatalog } from "@source-taster/contract-service/client";
import { createHash } from "node:crypto";
import { scoringRules } from "./scoring-rules.ts";
import type { Db } from "../db/prisma.ts";
import type { Config } from "../config.ts";
import {
  createDoiAdapters,
  systemSourceClock,
  type SourceBudget,
  type SourceClock,
  type SourceDispatch,
} from "../sources/doi.ts";
import { crossrefAdapter } from "../sources/crossref.ts";
import { openalexAdapter } from "../sources/openalex.ts";
import { europepmcAdapter } from "../sources/europepmc.ts";
import { semanticscholarAdapter } from "../sources/semanticscholar.ts";
import { arxivAdapter } from "../sources/arxiv.ts";
import { googlebooksAdapter } from "../sources/googlebooks.ts";
import { openlibraryAdapter } from "../sources/openlibrary.ts";
import { createWebSources } from "../sources/web.ts";
import { sourceBudget } from "../sources/budget.ts";
import { identifierBatches } from "../sources/batch.ts";
// Identifier lookups of all Reference runs in this process share batches.
const processBatches = identifierBatches();
export function referenceExecution(
  config: Config,
  db: Db,
  context: {
    clock?: SourceClock;
    signal?: AbortSignal;
    dispatchSource?: (
      send: () => Promise<SourceDispatch | null>,
    ) => Promise<SourceDispatch | null>;
    beforeSource?: (source: SourceName) => Promise<void>;
    /** Replaces the shared permit budget (deterministic permit tests, #299). */
    budget?: (settings: SearchSettings) => SourceBudget;
  } = {},
) {
  const clock = context.clock ?? systemSourceClock;
  const bibliographic = !!config.bibliographicPreview;
  // References are matched by their whole text (#535). The field search stays
  // for the tests of the Data source edge until they are moved.
  const byText = bibliographic && !config.fieldSearch;
  // Without the bibliographic preview, the DOI tracer keeps its default
  // pacing, and a permit wait bounded only by the Reference deadline
  // (ADR-0029).
  const settings: SearchSettings = bibliographic
    ? config.searchSettings
    : {
        ...defaultSearchSettings,
        sources: Object.fromEntries(
          Object.entries(defaultSearchSettings.sources).map(([name, s]) => [
            name,
            { ...s, maxWaitMs: referenceDeadlineMs },
          ]),
        ) as SearchSettings["sources"],
      };
  const openalexSettings = config.openalexEnabled
    ? {
        openalexDoiStrategy: "lookup-first-search-if-unidentified",
        openalexDailySearchCap:
          settings.openalexDailySearchCap ?? defaultOpenAlexDailySearchCap,
        openalexPool: "daily-free-allowance",
      }
    : undefined;
  // Exact settings enter the Search strategy version (spec #70).
  const settingsVersion = createHash("sha256")
    .update(JSON.stringify(canonical({ ...settings, ...openalexSettings })))
    .digest("hex")
    .slice(0, 16);
  const rules = scoringRules(config.comparisonProfile);
  const budget = () =>
    context.budget?.(settings) ??
    sourceBudget(db, context.signal, clock, settings);
  const googleBooksAllowed = async (deadline: number) => {
    const remaining = deadline - clock.now();
    if (!config.googlebooksApiKey || !config.commerceOrigin || remaining <= 0)
      return false;
    const timeout = AbortSignal.timeout(Math.min(1000, remaining));
    try {
      const catalog = await readCommerceCatalog({
        baseUrl: config.commerceOrigin,
        signal: context.signal
          ? AbortSignal.any([timeout, context.signal])
          : timeout,
      });
      return catalog.packs.length === 0 && catalog.pro.length === 0;
    } catch {
      return false;
    }
  };
  return async (
    reference: StructuredReference,
    execution?: { startedAt: number },
  ) => {
    // Extended Crossref/OpenAlex book metadata only with the bibliographic
    // preview. The text search does not know the type in advance.
    const bookMetadata =
      byText || (bibliographic && isBookReference(reference.csl.type));
    const adapters = createDoiAdapters({
      bookMetadata,
      resolverBase: config.resolverBase,
      crossrefBase: config.crossrefBase,
      budget: budget(),
      googleBooksAllowed,
      googlebooksApiKey: config.googlebooksApiKey,
      openlibraryContact: config.openlibraryContact,
      ...(bibliographic
        ? {
            settings,
            timeoutReason: "timeout",
            permitDeadlineReason: "deadline",
          }
        : {}),
      userAgentContact: config.userAgentContact,
      beforeRequest: context.beforeSource,
      dispatch: context.dispatchSource,
      clock,
      signal: context.signal,
      batches: processBatches,
    });
    const options = {
      ...adapters,
      now: clock.now,
      parameters: config.comparisonProfile,
      rules,
    } as const;
    const verify = bibliographic
      ? (byText ? createTextVerification : createBibliographicVerification)({
          ...options,
          settings,
          settingsVersion,
          sources: [
            ...(config.openalexEnabled
              ? [
                  openalexAdapter(
                    adapters.request,
                    config.openalexBase!,
                    bookMetadata,
                    config.openalexApiKey,
                  ),
                ]
              : []),
            crossrefAdapter(
              adapters.request,
              config.crossrefBase,
              adapters.source,
              adapters.project,
            ),
            ...(config.europepmcEnabled
              ? [europepmcAdapter(adapters.request, config.europepmcBase!)]
              : []),
            ...(config.semanticscholarEnabled
              ? [
                  semanticscholarAdapter(
                    adapters.request,
                    adapters.batched,
                    config.semanticscholarBase!,
                  ),
                ]
              : []),
            ...(config.arxivEnabled
              ? [
                  arxivAdapter(
                    adapters.request,
                    adapters.batched,
                    config.arxivBase!,
                  ),
                ]
              : []),
            ...(config.openlibraryEnabled
              ? [openlibraryAdapter(adapters.request, config.openlibraryBase!)]
              : []),
            ...(config.googlebooksEnabled
              ? [
                  googlebooksAdapter(
                    adapters.request,
                    config.googlebooksBase!,
                    googleBooksAllowed,
                    clock.now,
                  ),
                ]
              : []),
          ],
        })
      : createDoiVerification(options);
    // Without a web route, a web page is searched like any other Reference.
    const web =
      bibliographic &&
      isWebReference(reference.csl.type) &&
      (!byText || !!config.urlEnabled || !!config.internetarchiveEnabled);
    const outcome =
      web && !reference.csl.DOI
        ? undefined
        : await verify(reference, execution);
    if (outcome?.kind === "verdict" && openalexSettings)
      Object.assign(outcome.searchConfiguration, openalexSettings);
    if (
      web &&
      (!reference.csl.DOI ||
        (outcome?.kind === "verdict" &&
          outcome.reasons.includes("url-verification-incomplete") &&
          outcome.identity.kind === "supplied-doi"))
    ) {
      return createWebVerification({
        sources: createWebSources({
          budget: budget(),
          clock,
          settings,
          signal: context.signal,
          fixtureBase: config.webFixtureBase,
          urlEnabled: !!config.urlEnabled,
          archiveEnabled: !!config.internetarchiveEnabled,
          beforeRequest: context.beforeSource,
          dispatch: context.dispatchSource,
        }),
        now: clock.now,
        settings,
        settingsVersion,
        rules,
        parameters: config.comparisonProfile,
      })(
        reference,
        execution,
        outcome?.kind === "verdict" ? outcome : undefined,
      );
    }
    return outcome!;
  };
}
function canonical(value: unknown): unknown {
  return value && typeof value === "object"
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [
            key,
            canonical((value as Record<string, unknown>)[key]),
          ]),
      )
    : value;
}

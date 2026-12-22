// SPDX-License-Identifier: AGPL-3.0-or-later
// The one mapping from a Measured configuration to the settings a verification
// process runs with (#515). The Quality gate measures a service started with
// these settings and the hosted runtime derives its own from the same mapping,
// so what was measured is what serves users.
import {
  optionalSources,
  type GateConfiguration,
} from "./configuration-types.ts";

/** Marks the comparison and search code paths that a configuration selects. */
export const previewSettings = [
  "SOURCE_TASTER_DOI_PREVIEW",
  "SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW",
] as const;

export function effectiveSettings(
  configuration: GateConfiguration,
): Record<string, string> {
  const settings: Record<string, string> = {
    SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
    SOURCE_TASTER_PLACEHOLDER_DELAY_MS: "0",
  };
  if (
    configuration.enabledSources.length > 0 ||
    configuration.searchSettings !== undefined
  )
    settings.SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW = "uncalibrated";
  for (const source of optionalSources)
    settings[`SOURCE_TASTER_${source.toUpperCase()}_ENABLED`] = String(
      configuration.enabledSources.includes(source),
    );
  if (configuration.comparisonParameters)
    settings.SOURCE_TASTER_COMPARISON_PARAMETERS = JSON.stringify(
      configuration.comparisonParameters,
    );
  if (configuration.searchSettings)
    settings.SOURCE_TASTER_SEARCH_SETTINGS = JSON.stringify(
      configuration.searchSettings,
    );
  return settings;
}

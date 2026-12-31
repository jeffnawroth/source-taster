// SPDX-License-Identifier: AGPL-3.0-or-later
export * from "./structuring.ts";
export * from "./verification.ts";
export {
  developmentProfile,
  createDevelopmentProfile,
  comparisonLimits,
  type ComparisonProfile,
} from "./comparison.ts";
export * from "./bibliographic.ts";
export { nearMatchAgreement, textMatchRules, wordingOf } from "./text-match.ts";
export * from "./text-verification.ts";
export * from "./search-settings.ts";
export { journalAbbreviationRules } from "./journal-abbreviations.ts";
export { normalizeIsbn } from "./isbn.ts";
export { normalizeDoi } from "./comparison.ts";

export * from "./web.ts";
export * from "./bibliography-selection.ts";

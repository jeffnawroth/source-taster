// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0017: a pure projection of one frozen Check snapshot into the report's
// reading order. It holds no persistence, performs no verification and does
// not touch Quota. The PDF adapter only lays this model out.
import type {
  Check,
  VerdictResult,
} from "@source-taster/contract-verification";
import type { ReportLanguage } from "@source-taster/contract-verification/report";
import type { CitationStyle } from "@source-taster/contract-common";
import { googleBooksVolumeUrl } from "@source-taster/brand/google-books";
import { m } from "@source-taster/i18n";
import { render } from "../citations/renderer.ts";
import { suggestionFields } from "../citations/suggestion.ts";

export type ReportVerdict = keyof typeof verdictLabels;

/** One piece of reading content below a heading, in reading order. */
export type Block =
  | {
      kind: "paragraph";
      text: string;
      keepWithNext?: boolean;
      appearance?:
        | "document"
        | "capture"
        | "snapshot"
        | "notice"
        | "summary"
        | "manual"
        | "timestamp"
        | "overview-note";
    }
  | { kind: "outcome"; text: string; verdict?: ReportVerdict }
  | { kind: "metadata"; text: string }
  | {
      kind: "labelled";
      label: string;
      text: string;
      face?: "Mono" | "Italic";
      verdict?: ReportVerdict;
    }
  | { kind: "list"; items: string[] }
  | {
      kind: "counts";
      label: string;
      items: { text: string; verdict?: ReportVerdict }[];
    }
  | { kind: "link"; label: string; url: string; googleBooksCredit?: string };
export interface Section {
  heading: string;
  blocks: Block[];
}
export interface ReportModel {
  language: ReportLanguage;
  title: string;
  /** The document title shown by viewers: the report title and, if given, the document name. */
  metaTitle: string;
  /** Pagination furniture; never part of the reading order. */
  footer: string;
  pageLabel(page: number, total: number): string;
  /** Title, document name, date and snapshot label. */
  front: Block[];
  overview: Section;
  references: Section[];
}

const verdictLabels = {
  correct: "verdict_correct",
  "exists-with-deviations": "verdict_exists",
  "mixed-citation": "verdict_mixed",
  "doi-conflict": "verdict_doi_conflict",
  "not-found": "verdict_not_found",
  "not-verifiable": "verdict_not_verifiable",
} as const;
const reasons = {
  "url-unavailable": "reason_url_unavailable",
  "web-original-unavailable": "reason_web_original_unavailable",
  "outside-coverage": "reason_outside_coverage",
  "doi-nonexistent": "reason_doi_nonexistent",
  "foreign-doi": "reason_foreign_doi",
  "mandatory-resolution-incomplete": "reason_resolution_incomplete",
  "metadata-unavailable": "reason_metadata_unavailable",
  "url-verification-incomplete": "reason_url_incomplete",
  "identity-unresolved": "reason_identity_unresolved",
  "development-route-incomplete": "reason_route_incomplete",
  identified: "reason_identified",
  "fields-differ": "reason_fields_differ",
  "mixed-components": "reason_mixed_components",
  "search-completed": "reason_search_completed",
  "ambiguous-identity": "reason_ambiguous_identity",
  "insufficient-search": "reason_insufficient_search",
  "sources-unavailable": "reason_sources_unavailable",
} as const;
const statuses = {
  running: "status_running",
  cancelled: "status_cancelled",
  failed: "status_failed",
  "not-checked": "status_not_checked",
} as const;
const sourceNames: Record<string, string> = {
  "doi.org": "doi.org",
  crossref: "Crossref",
  openalex: "OpenAlex",
  europepmc: "Europe PMC",
  semanticscholar: "Semantic Scholar",
  arxiv: "arXiv",
  openlibrary: "Open Library",
  googlebooks: "Google Books",
  url: "URL",
  internetarchive: "Internet Archive",
};
const fieldLabels = {
  type: "field_type",
  arXiv: "field_arxiv",
  title: "field_title",
  author: "field_author",
  issued: "field_issued",
  "container-title": "field_container",
  "container-title-short": "field_container_short",
  DOI: "field_doi",
  volume: "field_volume",
  page: "field_page",
  issue: "field_issue",
  ISBN: "field_isbn",
  PMID: "field_pmid",
  PMCID: "field_pmcid",
  URL: "field_url",
  publisher: "field_publisher",
  "publisher-place": "field_place",
  "article-number": "field_article_number",
  edition: "field_edition",
  ISSN: "field_issn",
} as const;

/** Values are the Reference's own data: shown as supplied, never translated. */
function raw(value: unknown, unknown: string): string {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return unknown;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((v) => raw(v, unknown)).join("; ");
  if (typeof value === "object")
    return Object.values(value)
      .map((v) => raw(v, unknown))
      .join(" ");
  return typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
    ? `${value}`
    : "";
}
const stamp = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

export interface ReportInput {
  check: Check;
  language: ReportLanguage;
  style: CitationStyle;
  documentName?: string;
  /** When the snapshot was frozen (generation began). */
  capturedAt: string;
}

export function buildReport(input: ReportInput): ReportModel {
  const { check, language } = input;
  const locale = { locale: language } as const;
  const unknown = m.workspace_unknown({}, locale);
  const references = check.references;
  const intermediate = check.state !== "ended";
  const when = stamp(input.capturedAt);
  const verdictName = (key: keyof typeof verdictLabels) =>
    m[verdictLabels[key]]({}, locale);

  const eligible = references.map((reference) => suggestionFields(reference));
  const present = eligible.flatMap((fields, index) =>
    fields ? [{ index, fields }] : [],
  );
  const suggestions = present.length
    ? render(
        present.map((entry) => entry.fields),
        input.style,
        true,
      ).entries
    : [];
  const suggestionFor = (index: number) => {
    const at = present.findIndex((entry) => entry.index === index);
    return at >= 0 ? (suggestions[at]?.text ?? null) : null;
  };
  const styleName = input.style;

  const counts = new Map<string, number>();
  const versions = new Set<string>();
  for (const reference of references) {
    const outcome = reference.outcome;
    const label =
      outcome.kind === "status"
        ? m[statuses[outcome.status]]({}, locale)
        : verdictName(reference.manualOverride?.verdict ?? outcome.verdict);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    if (outcome.kind === "verdict") versions.add(outcome.scoringRules.version);
  }

  const front: Block[] = [
    {
      kind: "labelled",
      label: m.report_check_id({}, locale),
      text: check.id,
      face: "Mono",
    },
  ];
  if (input.documentName)
    front.push({
      kind: "paragraph",
      text: input.documentName,
      appearance: "document",
    });
  front.push({
    kind: "paragraph",
    text: `${m.report_date({}, locale)}: ${when}`,
    appearance: "capture",
  });
  front.push({
    kind: "paragraph",
    text: (intermediate ? m.report_intermediate : m.report_final)(
      { date: when },
      locale,
    ),
    appearance: "snapshot",
  });

  const overview: Section = {
    heading: m.report_overview({}, locale),
    blocks: [
      {
        kind: "labelled",
        label: m.report_check_state({}, locale),
        text: (intermediate ? m.report_state_running : m.report_state_ended)(
          {},
          locale,
        ),
      },
      {
        kind: "paragraph",
        text: m.report_summary_total({ count: references.length }, locale),
        appearance: "summary",
      },
      {
        kind: "paragraph",
        text: m.workspace_human({}, locale),
      },
      {
        kind: "counts",
        label: m.report_verdict_counts({}, locale),
        items: (Object.keys(verdictLabels) as ReportVerdict[]).map(
          (verdict) => ({
            verdict,
            text: m.report_summary_item(
              {
                label: verdictName(verdict),
                count: counts.get(verdictName(verdict)) ?? 0,
              },
              locale,
            ),
          }),
        ),
      },
      {
        kind: "counts",
        label: m.report_status_counts({}, locale),
        items: Object.values(statuses).map((key) => ({
          text: m.report_summary_item(
            {
              label: m[key]({}, locale),
              count: counts.get(m[key]({}, locale)) ?? 0,
            },
            locale,
          ),
        })),
      },
      ...(versions.size
        ? [
            {
              kind: "labelled" as const,
              label: m.report_scoring_versions({}, locale),
              text: [...versions].join(", "),
              face: "Mono" as const,
            },
          ]
        : []),
    ],
  };

  const sections = references.map((reference, index): Section => {
    const blocks: Block[] = [
      {
        kind: "labelled",
        label: m.structuring_original({}, locale),
        text: reference.originalText,
      },
    ];
    const outcome = reference.outcome;
    if (outcome.kind === "status") {
      blocks.unshift({
        kind: "outcome",
        text: `${m.report_status({}, locale)}: ${m[statuses[outcome.status]]({}, locale)}`,
      });
    } else {
      const manual = reference.manualOverride;
      blocks.unshift({
        kind: "outcome",
        text: `${m.report_verdict({}, locale)}: ${verdictName(manual?.verdict ?? outcome.verdict)}`,
        verdict: manual?.verdict ?? outcome.verdict,
      });
      if (manual) {
        blocks.push({
          kind: "paragraph",
          text: m.override_manual(
            { verdict: verdictName(manual.verdict) },
            locale,
          ),
          appearance: "manual",
        });
        blocks.push({
          kind: "paragraph",
          text: m.override_system(
            { verdict: verdictName(outcome.verdict) },
            locale,
          ),
          appearance: "manual",
        });
        blocks.push({
          kind: "paragraph",
          text: m.report_manual_since(
            { date: stamp(manual.createdAt) },
            locale,
          ),
          appearance: "timestamp",
        });
      }
      blocks.push(...explanation(outcome, locale, unknown));
      const result = reference.results[0];
      const currentResult =
        result?.revision === reference.revision &&
        result.outcome.kind === "verdict"
          ? result
          : undefined;
      blocks.push({
        kind: "labelled",
        label: m.report_field_revision({}, locale),
        text: String(reference.revision),
        face: "Mono",
      });
      if (currentResult)
        blocks.push({
          kind: "labelled",
          label: m.report_result_id({}, locale),
          text: currentResult.id,
          face: "Mono",
        });
      const revision = reference.revisions.find(
        (r) => r.revision === reference.revision,
      );
      if (revision)
        blocks.push({
          kind: "labelled",
          label: m.report_origin({}, locale),
          text: m[
            {
              user: "report_origin_user",
              parser: "report_origin_parser",
              ai: "report_origin_ai",
            }[revision.provenance] as
              "report_origin_user" | "report_origin_parser" | "report_origin_ai"
          ]({}, locale),
        });
      blocks.push({
        kind: "paragraph",
        text: m.report_checked_fields({}, locale),
        keepWithNext: true,
      });
      for (const [key, value] of Object.entries(outcome.reference.csl)) {
        blocks.push({
          kind: "labelled",
          label:
            key in fieldLabels
              ? m[fieldLabels[key as keyof typeof fieldLabels]]({}, locale)
              : key,
          text: raw(value, unknown),
          ...([
            "DOI",
            "page",
            "ISBN",
            "ISSN",
            "PMID",
            "PMCID",
            "arXiv",
          ].includes(key)
            ? { face: "Mono" as const }
            : {}),
        });
      }
      if (outcome.reference.ai) {
        blocks.push({ kind: "paragraph", text: m.ai_uncertainty({}, locale) });
        if (outcome.reference.ai.changedFields.length)
          blocks.push({
            kind: "labelled",
            label: m.ai_changed({}, locale),
            text: outcome.reference.ai.changedFields
              .map((key) =>
                key in fieldLabels
                  ? m[fieldLabels[key as keyof typeof fieldLabels]]({}, locale)
                  : key,
              )
              .join(", "),
          });
      }

      blocks.push({
        kind: "metadata",
        text: `${m.scoring_rules_label({}, locale)}: ${outcome.scoringRules.version}`,
      });
    }
    const suggestion = suggestionFor(index);
    blocks.push({
      kind: "labelled",
      label: m.correction_heading({}, locale),
      text: suggestion ?? m.report_no_suggestion({}, locale),
      ...(suggestion ? { face: "Italic" as const } : {}),
    });
    if (suggestion)
      blocks.push({
        kind: "paragraph",
        text: m.report_suggestion_style({ style: styleName }, locale),
      });
    return {
      heading: `${m.report_reference_heading({ slot: reference.slot }, locale)}${outcome.kind === "verdict" && typeof outcome.reference.csl.title === "string" ? ` · ${outcome.reference.csl.title}` : ""}`,
      blocks,
    };
  });

  return {
    language,
    title: m.report_title({}, locale),
    metaTitle: input.documentName
      ? `${m.report_title({}, locale)} – ${input.documentName}`
      : m.report_title({}, locale),
    footer: m.report_footer({}, locale),
    pageLabel: (page, total) => m.report_page({ page, total }, locale),
    front,
    overview,
    references: sections,
  };
}

function explanation(
  outcome: VerdictResult,
  locale: { readonly locale: ReportLanguage },
  unknown: string,
): Block[] {
  const blocks: Block[] = [];
  if (outcome.reasons.length)
    blocks.push({
      kind: "labelled",
      label: m.report_reasons({}, locale),
      text: outcome.reasons.map((r) => m[reasons[r]]({}, locale)).join(" "),
    });
  if (outcome.retraction === "retracted")
    blocks.push({ kind: "paragraph", text: m.report_retracted({}, locale) });
  if (outcome.failedSources.length)
    blocks.push({
      kind: "labelled",
      label: m.failed_sources_heading({}, locale),
      text: outcome.failedSources.map((s) => sourceNames[s] ?? s).join(", "),
      face: "Mono",
    });
  const best = outcome.candidates.find((c) => c.id === outcome.bestMatchId);
  if (!best) {
    blocks.push({ kind: "paragraph", text: m.workspace_no_best({}, locale) });
    return blocks;
  }
  blocks.push({
    kind: "labelled",
    label: m.report_best_match({}, locale),
    text: best.id,
    face: "Mono",
  });
  if (best.source === "googlebooks") {
    const url = googleBooksVolumeUrl(best.id);
    if (url)
      blocks.push({
        kind: "link",
        label: m.google_books_link({}, locale),
        googleBooksCredit: m.google_books_credit({}, locale),
        url,
      });
  }
  const differing = best.fields.filter(
    (field) =>
      (field.score && !field.score.fullAgreement) || field.agreement === false,
  );
  if (!differing.length)
    blocks.push({
      kind: "paragraph",
      text: m.report_no_differences({}, locale),
    });
  else {
    blocks.push({
      kind: "paragraph",
      text: m.report_differences({}, locale),
      keepWithNext: true,
    });
    blocks.push({
      kind: "list",
      items: differing.map((field) => {
        const label =
          field.field in fieldLabels
            ? m[fieldLabels[field.field as keyof typeof fieldLabels]](
                {},
                locale,
              )
            : field.field;
        return `${label}. ${m.report_reference_value({}, locale)}: ${raw(field.reference, unknown)}. ${m.report_candidate_value({}, locale)}: ${raw(field.candidate, unknown)}`;
      }),
    });
  }
  const doi = best.csl.DOI;
  if (doi && /^10\.\d{4,9}\/\S+$/iu.test(doi))
    blocks.push({
      kind: "link",
      label: m.report_doi_link({}, locale),
      url: `https://doi.org/${doi.split("/").map(encodeURIComponent).join("/")}`,
    });
  return blocks;
}

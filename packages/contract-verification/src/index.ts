// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
// Public transport schemas for the launch verification API.
import { z } from "zod";
import { envelope, QuotaSlot } from "../../contract-common/src/index.ts";
import * as structuring from "./structuring.ts";
import { BibliographyDocument } from "./document.ts";
import { AiReference, AiStructuringResult } from "./ai.ts";
import { SourceSpan } from "./structuring.ts";
export * from "../../contract-common/src/index.ts";
export * from "./structuring.ts";
export const Verdict = z
  .enum([
    "correct",
    "exists-with-deviations",
    "mixed-citation",
    "doi-conflict",
    "not-found",
    "not-verifiable",
  ])
  .meta({ id: "Verdict" });
export const Score = z
  .object({
    value: z.number().int().min(0).max(100000000),
    fullAgreement: z.boolean(),
  })
  .meta({ id: "Score" });
export const ReferenceStatus = z
  .enum(["running", "cancelled", "failed", "not-checked"])
  .meta({ id: "ReferenceStatus" });
export const CheckEndReason = z.enum([
  "completed",
  "cancelled",
  "lease-expired",
]);
export const CheckState = z
  .enum(["running", "ended"])
  .meta({ id: "CheckState" });
export const CheckId = z.uuid();
const eventBase = { seq: z.number().int().positive(), checkId: CheckId };
export const CheckUpdatedEvent = z
  .object({
    ...eventBase,
    type: z.literal("check.updated"),
    state: CheckState,
    endReason: CheckEndReason.nullable(),
  })
  .meta({ id: "CheckUpdatedEvent" });
export type Verdict = z.infer<typeof Verdict>;
export type Score = z.infer<typeof Score>;
export type ReferenceStatus = z.infer<typeof ReferenceStatus>;
export type CheckEndReason = z.infer<typeof CheckEndReason>;
export type CheckState = z.infer<typeof CheckState>;
export type CheckId = z.infer<typeof CheckId>;
export type CheckUpdatedEvent = z.infer<typeof CheckUpdatedEvent>;
export { type BibliographyDocument } from "./document.ts";
const CandidateDataSource = z.enum([
  "crossref",
  "openalex",
  "europepmc",
  "semanticscholar",
  "arxiv",
  "openlibrary",
  "googlebooks",
  "url",
  "internetarchive",
]);
const SourceName = z.enum(["doi.org", ...CandidateDataSource.options]);
const Operation = z.enum([
  "doi",
  "pmid",
  "pmcid",
  "arxiv",
  "isbn",
  "combined",
  "title",
  "authors-year",
  "url",
  "archive",
]);
/** Native arXiv identifier supplied with a Reference. */
export const StructuredCsl = structuring.StructuredCsl.extend({
  arXiv: z.string().optional(),
}).meta({ id: "StructuredCslV2" });
export type StructuredCsl = z.infer<typeof StructuredCsl>;
export const StructuredReference = AiReference.extend({
  csl: StructuredCsl,
  /** Library import provenance; `fields` is the immutable import projection. */
  imported: z
    .object({
      format: z.enum(["bibtex", "ris"]),
      unsupported: z.array(z.object({ name: z.string(), value: z.string() })),
      fields: StructuredCsl,
    })
    .optional(),
}).meta({ id: "StructuredReferenceV2" });
/** A BibTeX or RIS library file's text, decoded as UTF-8 without dropping a BOM. */
export const LibraryInput = z
  .strictObject({
    format: z.enum(["bibtex", "ris"]),
    text: z
      .string()
      .min(1)
      .max(20 * 1024 * 1024, { message: "library-size" })
      .refine(
        (text) => new TextEncoder().encode(text).byteLength <= 20 * 1024 * 1024,
        { message: "library-size" },
      ),
  })
  .meta({ id: "LibraryInputV2" });
export type LibraryInput = z.infer<typeof LibraryInput>;
export const CreateCheckRequest = z
  .union([
    z.strictObject({
      extraction: z.strictObject({
        text: z.string().min(1).max(20_971_520),
        regions: z.array(SourceSpan).max(1000).optional(),
        result: AiStructuringResult,
      }),
    }),
    z.object({ library: LibraryInput }),
    // Not trimmed: document offsets must stay exact.
    z.object({ text: z.string().regex(/\S/u) }),
    z.strictObject({
      document: z.strictObject({
        text: z.string().min(1),
        regions: z.array(SourceSpan).max(1000),
      }),
    }),
    z.object({
      references: z
        .array(
          z.object({
            originalText: z.string().min(1),
            fields: StructuredCsl,
            authorsTruncated: z.boolean().optional(),
          }),
        )
        .min(1),
    }),
  ])
  .meta({ id: "CreateCheckRequestV2" });
export type CreateCheckRequest = z.input<typeof CreateCheckRequest>;
export const RetractionEvidence = z
  .object({
    source: z.enum(["crossref", "openalex", "europepmc"]),
    candidateId: z.string(),
    observedAt: z.string(),
  })
  .meta({ id: "RetractionEvidenceV2" });
export const FieldComparison = z
  .object({
    field: z.string(),
    reference: z.unknown(),
    candidate: z.unknown(),
    score: Score.nullable(),
    reason: z.enum([
      "compared",
      "missing-reference",
      "missing-candidate",
      "not-determinable",
      "unweighted",
      "resource-limit",
    ]),
    agreement: z.boolean().optional(),
    journalAbbreviation: z
      .object({
        outcome: z.enum(["match", "different", "not-determinable"]),
        reason: z.enum([
          "attested-match",
          "attested-other-journal",
          "no-attestation",
        ]),
        attestations: z.array(
          z.object({
            source: z.enum(["nlm", "crossref", "europepmc", "semanticscholar"]),
            role: z.enum(["candidate", "reference"]),
            journalTitle: z.string(),
            abbreviation: z.string(),
            nlmId: z.string().optional(),
            snapshotDate: z.string().optional(),
          }),
        ),
      })
      .optional(),
  })
  .meta({ id: "FieldComparisonV2" });
export const Candidate = z
  .object({
    id: z.string(),
    source: CandidateDataSource,
    origin: Operation,
    slot: z.number().int().min(1).max(5),
    retrievedAt: z.string(),
    csl: StructuredCsl,
    raw: z.unknown(),
    fields: z.array(FieldComparison),
    score: Score.nullable(),
    identifiers: z.array(z.string()).optional(),
    identityAmbiguous: z.boolean().optional(),
    retractionEvidence: RetractionEvidence.optional(),
  })
  .meta({ id: "CandidateV2" });
export const WebObservation = z
  .object({
    originalUrl: z.string(),
    finalUrl: z.string(),
    status: z.number().int(),
    title: z.string().optional(),
    redirectTarget: z.string().optional(),
    archiveUrl: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .meta({ id: "WebObservationV2" });
export const SourceEvidence = z
  .object({
    source: SourceName,
    operation: Operation,
    outcome: z.enum([
      "exists",
      "redirect",
      "nonexistent",
      "candidate",
      "no-record",
      "unavailable",
      "disabled",
      "skipped",
      "unsupported",
    ]),
    reason: z.string().optional(),
    reasonDetail: z.literal("daily-search-cap-reached").optional(),
    status: z.number().int().optional(),
    durationMs: z.number().int().nonnegative(),
    attempts: z.number().int().min(0).max(2),
    observedAt: z.string(),
    raw: z.unknown().optional(),
    web: WebObservation.optional(),
    skippedDuplicates: z.array(z.string()).optional(),
    unusedSlots: z.number().int().nonnegative().optional(),
    identifierAmbiguity: z.array(z.string()).optional(),
  })
  .meta({ id: "SourceEvidenceV2" });
export const VerdictResult = z
  .object({
    kind: z.literal("verdict"),
    measuredConfigurationId: z.string().optional(),
    verdict: Verdict,
    reference: StructuredReference,
    scoringRules: z.object({
      version: z.string(),
      calibration: z.enum(["uncalibrated", "calibrated"]),
      unicode: z.string(),
      icu: z.string(),
      profile: z.record(z.string(), z.number().int()),
    }),
    searchStrategyVersion: z.string(),
    searchConfiguration: z.record(
      z.string(
        // Not trimmed: document offsets must stay exact.
      ),
      z.union([z.string(), z.number().int()]),
    ),
    identity: z
      .object({
        kind: z.literal("verdict"),
        measuredConfigurationId: z.string().optional(),
        verdict: Verdict,
        reference: StructuredReference,
        scoringRules: z.object({
          version: z.string(),
          calibration: z.enum(["uncalibrated", "calibrated"]),
          unicode: z.string(),
          icu: z.string(),
          profile: z.record(z.string(), z.number().int()),
        }),
        searchStrategyVersion: z.string(),
        searchConfiguration: z.record(
          z.string(
            // Not trimmed: document offsets must stay exact.
          ),
          z.union([z.string(), z.number().int()]),
        ),
        identity: z.object({
          kind: z.enum([
            "supplied-doi",
            "independent-bibliography",
            "unresolved",
          ]),
          candidateId: z.string().optional(),
        }),
        bestMatchId: z.string().nullable(),
        candidates: z.array(Candidate).max(5),
        evidence: z.array(SourceEvidence),
        reasons: z.array(
          z.enum([
            "outside-coverage",
            "doi-nonexistent",
            "foreign-doi",
            "mandatory-resolution-incomplete",
            "metadata-unavailable",
            "url-verification-incomplete",
            "identity-unresolved",
            "development-route-incomplete",
            "identified",
            "fields-differ",
          ]),
        ),
        failedSources: z.array(z.enum(["doi.org", "crossref"])),
        retraction: z.literal("unknown"),
      })
      .meta({ id: "VerdictResult" })
      .shape.identity.extend({
        kind: z.enum([
          "supplied-doi",
          "supplied-identifier",
          "independent-bibliography",
          "unresolved",
          "web-url",
          "web-archive",
        ]),
      }),
    bestMatchId: z.string().nullable(),
    candidates: z.array(Candidate).max(25),
    evidence: z.array(SourceEvidence),
    reasons: z.array(
      z.enum([
        ...z
          .object({
            kind: z.literal("verdict"),
            measuredConfigurationId: z.string().optional(),
            verdict: Verdict,
            reference: StructuredReference,
            scoringRules: z.object({
              version: z.string(),
              calibration: z.enum(["uncalibrated", "calibrated"]),
              unicode: z.string(),
              icu: z.string(),
              profile: z.record(z.string(), z.number().int()),
            }),
            searchStrategyVersion: z.string(),
            searchConfiguration: z.record(
              z.string(
                // Not trimmed: document offsets must stay exact.
              ),
              z.union([z.string(), z.number().int()]),
            ),
            identity: z.object({
              kind: z.enum([
                "supplied-doi",
                "independent-bibliography",
                "unresolved",
              ]),
              candidateId: z.string().optional(),
            }),
            bestMatchId: z.string().nullable(),
            candidates: z.array(Candidate).max(5),
            evidence: z.array(SourceEvidence),
            reasons: z.array(
              z.enum([
                "outside-coverage",
                "doi-nonexistent",
                "foreign-doi",
                "mandatory-resolution-incomplete",
                "metadata-unavailable",
                "url-verification-incomplete",
                "identity-unresolved",
                "development-route-incomplete",
                "identified",
                "fields-differ",
              ]),
            ),
            failedSources: z.array(z.enum(["doi.org", "crossref"])),
            retraction: z.literal("unknown"),
          })
          .meta({ id: "VerdictResult" }).shape.reasons.element.options,
        "mixed-components",
        "search-completed",
        "ambiguous-identity",
        "insufficient-search",
        "sources-unavailable",
        "url-unavailable",
        "web-original-unavailable",
      ]),
    ),
    failedSources: z.array(SourceName),
    retraction: z.enum(["unknown", "retracted"]),
    retractionEvidence: z.array(RetractionEvidence).optional(),
  })
  .meta({ id: "VerdictResultV2" });
export type VerdictResult = z.infer<typeof VerdictResult>;
export type Candidate = z.infer<typeof Candidate>;
export type SourceEvidence = z.infer<typeof SourceEvidence>;
export const ReferenceOutcome = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("status"), status: ReferenceStatus }),
    VerdictResult.strict(),
  ])
  .meta({ id: "ReferenceOutcomeV2" });
export type ReferenceOutcome = z.infer<typeof ReferenceOutcome>;
export const ReferenceProgress = z.enum([
  ...z.enum(["queued", "checking", "doi.org", "crossref", "ended"]).options,
  "openalex",
  "europepmc",
  "semanticscholar",
  "arxiv",
  "openlibrary",
  "googlebooks",
  "url",
  "internetarchive",
]);
export type ReferenceProgress = z.infer<typeof ReferenceProgress>;
export const FieldRevision = z.object({
  revision: z.number().int().positive(),
  reference: StructuredReference,
  provenance: z.enum(["parser", "user", "ai"]),
  createdAt: z.string(),
});
/** A separate manual layer; immutable system outcomes remain untouched. */
export const ManualOverride = z.object({
  id: z.uuid(),
  resultId: z.uuid(),
  verdict: Verdict,
  createdAt: z.string(),
});
export type ManualOverride = z.infer<typeof ManualOverride>;
export const SetManualOverrideRequest = z.strictObject({
  expectedRevision: z.number().int().positive(),
  resultId: z.uuid(),
  expectedOverrideId: z.uuid().nullable(),
  verdict: Verdict,
});
export type SetManualOverrideRequest = z.infer<typeof SetManualOverrideRequest>;
export const HistoricalResult = z.object({
  measuredConfigurationId: z.string().optional(),
  scoringRulesVersion: z.string().optional(),
  id: z.uuid(),
  revision: z.number().int().positive(),
  generation: z.number().int().nonnegative(),
  createdAt: z.string(),
  outcome: ReferenceOutcome,
  manualOverride: ManualOverride.nullable(),
});
export const ReferenceSlot = z
  .object({
    slot: z.number().int().positive(),
    originalText: z.string(),
    outcome: ReferenceOutcome,
    progress: ReferenceProgress,
    revision: z.number().int().positive(),
    fields: StructuredCsl,
    authorsTruncated: z.boolean().optional(),
    revisions: z.array(FieldRevision),
    results: z.array(HistoricalResult),
    manualOverride: ManualOverride.nullable(),
    manualOverrideReset: z.boolean(),
    quotaEffect: z.enum(["free-recheck", "new-work"]),
  })
  .meta({ id: "ReferenceSlotV2" });
export type ReferenceSlot = z.infer<typeof ReferenceSlot>;
export const Check = z
  .object({
    measuredConfigurationId: z.string().optional(),
    id: CheckId,
    state: CheckState,
    lastEventSeq: z.number().int().nonnegative(),
    lastEventCursor: z.string(),
    leaseRenewAfterMs: z.number().int().positive(),
    endReason: CheckEndReason.nullable(),
    references: z.array(ReferenceSlot),
    document: BibliographyDocument.nullable().optional(),
  })
  .meta({ id: "CheckV2" });
export type Check = z.infer<typeof Check>;
export const CheckResponse = envelope(Check).meta({
  id: "CheckResponseV2",
});
export type CheckResponse = z.infer<typeof CheckResponse>;
/** Current Quota of the acting Owner; `null` data when the installation holds no Quota. */
export const QuotaResponse = envelope(QuotaSlot).meta({
  id: "QuotaResponseV2",
});
/** Optional cap on how many References of a new Check start: the first N in input order. */
export const MaxReferences = z.coerce.number().int().min(1).max(2000);
export const ReferenceUpdatedEvent = z
  .object({
    ...eventBase,
    type: z.literal("reference.updated"),
    reference: ReferenceSlot.partial()
      .required({ slot: true, outcome: true, progress: true })
      .extend({ removed: z.literal(true).optional() }),
  })
  .meta({ id: "ReferenceUpdatedEventV2" });
export const CheckEvent = z
  .discriminatedUnion("type", [CheckUpdatedEvent, ReferenceUpdatedEvent])
  .meta({ id: "CheckEventV2" });
export type CheckEvent = z.infer<typeof CheckEvent>;
export function isFinalEvent(event: CheckEvent): boolean {
  return event.type === "check.updated" && event.state === "ended";
}

export const SaveFieldsRequest = z.strictObject({
  expectedRevision: z.number().int().positive(),
  fields: StructuredCsl.strict(),
  authorsTruncated: z.boolean().optional(),
  recheck: z.boolean(),
});
export type SaveFieldsRequest = z.infer<typeof SaveFieldsRequest>;

export const RecheckRequest = z.strictObject({
  expectedRevision: z.number().int().positive(),
});
export type RecheckRequest = z.infer<typeof RecheckRequest>;
export const EditReferenceListRequest = z.strictObject({
  expectedEventSeq: z.number().int().nonnegative(),
  add: z
    .array(
      z.strictObject({
        originalText: z.string().trim().min(1),
        fields: StructuredCsl.strict(),
        authorsTruncated: z.boolean().optional(),
      }),
    )
    .max(1000),
  remove: z.array(z.number().int().positive()).max(1000),
});
export type EditReferenceListRequest = z.infer<typeof EditReferenceListRequest>;

const PreparedSelection = z
  .array(
    z.object({ text: z.string().max(20_971_520), result: AiStructuringResult }),
  )
  .max(1000);
export const EditSelectionRequest = z.strictObject({
  prepared: PreparedSelection.optional(),
  expectedEventSeq: z.number().int().nonnegative(),
  regions: z.array(SourceSpan).max(1000),
});
export type EditSelectionRequest = z.infer<typeof EditSelectionRequest>;
export const SelectionPreviewResponse = z.object({
  data: z.object({
    prepared: PreparedSelection.optional(),
    expectedEventSeq: z.number().int().nonnegative(),
    regions: z.array(SourceSpan),
    unchanged: z.array(z.number().int().positive()),
    removed: z.array(z.number().int().positive()),
    added: z.number().int().nonnegative(),
    addedReferences: z.array(StructuredReference),
    total: z.number().int().nonnegative(),
    additionalQuota: z.number().int().nonnegative(),
    rejected: structuring.StructuringResult.shape.rejected,
  }),
  quota: envelope(Check).meta({ id: "CheckResponse" }).shape.quota,
});

export const History = z
  .object({
    enabled: z.boolean(),
    entries: z.array(
      z.object({
        id: z.uuid(),
        storedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
        label: z.string().max(120).optional(),
        locked: z.boolean(),
        referenceCount: z.number().int().nonnegative(),
      }),
    ),
  })
  .meta({ id: "History" });
export const HistoryResponse = z.object({ data: History, quota: QuotaSlot });

/** Account controls may receive consent only, never History entries or labels. */
export const HistoryConsent = z.strictObject({ enabled: z.boolean() }).meta({
  id: "HistoryConsent",
});
export const HistoryConsentResponse = z.strictObject({ data: HistoryConsent });

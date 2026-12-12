// SPDX-License-Identifier: AGPL-3.0-or-later
export type Language = "de" | "en";
export const languages: Language[] = ["de", "en"];
export const legalIds = ["legal-notice", "terms", "privacy", "withdrawal"];
export interface Review {
  reviewer: string;
  date: string;
  evidence: string;
  sha256: string;
}
export type LegalApproval = Review &
  (
    | { kind: "lawyer-reviewed" }
    | {
        kind: "operator-approved";
        generator: string;
        crossCheckDate: string;
      }
  );
export function legalApprovalLabel(
  language: Language,
  kind: LegalApproval["kind"] | undefined,
): string | undefined {
  if (kind === "operator-approved")
    return language === "de"
      ? "Betreiberfreigabe, mit einem Generator abgeglichen"
      : "Operator approval, generator cross-checked";
  if (kind === "lawyer-reviewed")
    return language === "de" ? "Anwaltlich geprüft" : "Lawyer reviewed";
}
export type WebsiteMode = "preview" | "publication";
export function assertPreviewAllowed(
  mode: WebsiteMode,
  nodeEnv = process.env.NODE_ENV,
) {
  if (mode === "preview" && nodeEnv === "production")
    throw new Error("Draft preview is local-only");
}
/** A release imagery manifest entry (`packages/release-imagery`, #215). */
export interface SocialImage {
  file: string;
  width: number;
  height: number;
  alt: Record<Language, string>;
}
export type SocialImageTag =
  { property: string; content: string } | { name: string; content: string };
/** The Open Graph (1200×630) and X card (2:1) images of a page language. */
export const socialImageFiles = (language: Language) => ({
  openGraph: `social-${language}-1200x630.png`,
  x: `x-${language}-1200x600.png`,
});
/**
 * #223: Open Graph and X card image tags for a page head. ogp.me defines
 * `og:image` as an absolute URL, so a build without a domain (the draft
 * preview) emits none rather than relative URLs. Width, height and alt text
 * come from the release imagery manifest; alt is in the page language.
 */
export function socialImageTags(
  domain: string | null,
  language: Language,
  images: readonly SocialImage[],
): SocialImageTag[] {
  if (!domain) return [];
  const image = (file: string) => {
    const entry = images.find((candidate) => candidate.file === file);
    if (!entry) throw new Error(`Release imagery manifest lacks ${file}`);
    const alt = entry.alt[language]?.trim();
    if (!alt) throw new Error(`Release imagery ${file} lacks ${language} alt`);
    return { url: new URL(`/${file}`, domain).href, alt, entry };
  };
  const files = socialImageFiles(language);
  const openGraph = image(files.openGraph);
  const x = image(files.x);
  return [
    { property: "og:image", content: openGraph.url },
    { property: "og:image:width", content: String(openGraph.entry.width) },
    { property: "og:image:height", content: String(openGraph.entry.height) },
    { property: "og:image:alt", content: openGraph.alt },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:image", content: x.url },
    { name: "twitter:image:alt", content: x.alt },
  ];
}

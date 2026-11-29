// SPDX-License-Identifier: AGPL-3.0-or-later
// WCAG 2.2 3.1.2 Language of Parts: text in another language than the
// interface carries a `lang` attribute where the language is known (#316).
//
// Two sources, never mixed up:
//  - the language a Data source states for a record (Crossref and OpenAlex
//    `language`), which describes the Candidate, never the user's Reference;
//  - the script of the text itself, for the clear non-Latin cases. A script
//    does not name a language, so an ambiguous one is tagged `und-<Script>`
//    ("undetermined", BCP 47), which says "not the interface language" without
//    guessing; an unambiguous one (Greek, Hangul, kana, Hebrew, Thai) names it.
// Latin-script text of unknown language stays unmarked and inherits the
// interface language: nothing reliable says which Latin-script language it is,
// and a wrong `lang` is worse than none.

type Script =
  | "Latn"
  | "Cyrl"
  | "Grek"
  | "Hani"
  | "Jpan"
  | "Kore"
  | "Arab"
  | "Hebr"
  | "Thai";

const scripts: readonly [Script, RegExp, string | undefined][] = [
  ["Cyrl", /\p{Script=Cyrillic}/gu, undefined],
  ["Grek", /\p{Script=Greek}/gu, "el"],
  ["Hebr", /\p{Script=Hebrew}/gu, "he"],
  ["Arab", /\p{Script=Arabic}/gu, undefined],
  ["Thai", /\p{Script=Thai}/gu, "th"],
  ["Kore", /\p{Script=Hangul}/gu, "ko"],
  ["Latn", /\p{Script=Latin}/gu, undefined],
];
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const han = /\p{Script=Han}/gu;
const letters = /\p{L}/gu;
const identifiers = /\bhttps?:\/\/\S+|\bdoi:\s*\S+|\b10\.\d{4,9}\/\S+/giu;
/** Share of a text's letters that one script must reach to name it. */
const dominance = 0.5;

const count = (text: string, pattern: RegExp) =>
  text.match(pattern)?.length ?? 0;

/** The script that holds at least half of the letters, if any. URLs and DOIs
 *  are Latin by construction and say nothing about the text around them. */
function dominantScript(text: string): Script | undefined {
  const prose = text.replace(identifiers, " ");
  const total = count(prose, letters);
  if (!total) return;
  const kanaCount = count(prose, kana);
  const hanCount = count(prose, han);
  // Kana only occurs in Japanese, so it names the language even among kanji.
  if (kanaCount && (kanaCount + hanCount) / total >= dominance) return "Jpan";
  if (hanCount / total >= dominance) return "Hani";
  for (const [script, pattern] of scripts)
    if (count(prose, pattern) / total >= dominance) return script;
}

/** The language attribute a script alone supports, or none for Latin. */
function scriptTag(script: Script | undefined): string | undefined {
  switch (script) {
    case undefined:
    case "Latn":
      return;
    case "Jpan":
      return "ja";
    case "Hani":
      return "und-Hani";
    default:
      return scripts.find(([s]) => s === script)?.[2] ?? `und-${script}`;
  }
}

/** The language of text the user supplied or a parser cut from it: a script
 *  finding only, because nothing else is known about a Reference. */
export function referenceLanguage(
  text: string | undefined,
): string | undefined {
  return text ? scriptTag(dominantScript(text)) : undefined;
}

const subtags = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;
/** A well-formed BCP 47 tag from a Data source's `language`, or none. Only
 *  Crossref and OpenAlex are read, because both document ISO 639-1 codes; other
 *  sources use bibliographic codes such as `ger`, which are not BCP 47. */
function validTag(value: unknown): string | undefined {
  if (typeof value !== "string" || !subtags.test(value)) return;
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return;
  }
}

/** The language a Crossref or OpenAlex record states for its work. */
export function recordLanguage(candidate: {
  source: string;
  raw?: unknown;
}): string | undefined {
  if (candidate.source !== "crossref" && candidate.source !== "openalex")
    return;
  const raw = candidate.raw;
  if (typeof raw !== "object" || raw === null || !("language" in raw)) return;
  return validTag(raw.language);
}

function recordScript(tag: string): Script | undefined {
  try {
    switch (new Intl.Locale(tag).maximize().script) {
      case "Latn":
        return "Latn";
      case "Cyrl":
        return "Cyrl";
      case "Grek":
        return "Grek";
      case "Hans":
      case "Hant":
        return "Hani";
      case "Jpan":
      case "Hira":
      case "Kana":
        return "Jpan";
      case "Kore":
      case "Hang":
        return "Kore";
      case "Arab":
        return "Arab";
      case "Hebr":
        return "Hebr";
      case "Thai":
        return "Thai";
    }
  } catch {
    return;
  }
}

/** The language of one field of a Candidate. The record's language wins when
 *  the text is written in the script that language uses; a title translated
 *  into another script than the record's language falls back to the script
 *  finding, and a mismatching Latin title is left unmarked. */
export function candidateLanguage(
  candidate: { source: string; raw?: unknown },
  text: string | undefined,
): string | undefined {
  if (!text) return;
  const script = dominantScript(text);
  const tag = recordLanguage(candidate);
  if (tag && script) {
    const stated = recordScript(tag);
    if (stated === script || (stated === "Jpan" && script === "Hani"))
      return tag;
  }
  return scriptTag(script);
}

/** Spreads onto an element whose whole content is `text`. */
export function langAttribute(
  tag: string | undefined,
): { lang: string } | Record<string, never> {
  return tag ? { lang: tag } : {};
}

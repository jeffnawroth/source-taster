// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  candidateLanguage,
  langAttribute,
  referenceLanguage,
} from "./text-language.ts";

/** Reference text inside a line of interface text. A `lang` attribute only
 *  appears when the language is known, so unmarked text adds no element. */
export function ReferenceText({ text }: { text: string | undefined }) {
  const lang = referenceLanguage(text);
  return lang ? <span lang={lang}>{text}</span> : <>{text}</>;
}

/** A field of a Candidate: its source's stated language where the script
 *  agrees, the script's otherwise. */
export function CandidateText({
  candidate,
  text,
  className,
}: {
  candidate: { source: string; raw?: unknown };
  text: string | undefined;
  className?: string | undefined;
}) {
  const lang = candidateLanguage(candidate, text);
  return lang || className ? (
    <span className={className} {...langAttribute(lang)}>
      {text}
    </span>
  ) : (
    <>{text}</>
  );
}

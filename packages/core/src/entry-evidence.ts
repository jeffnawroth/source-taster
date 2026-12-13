// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared, deterministic cues about whether a text line is bibliographic. Used by
// bibliography detection and by entry splitting so both read a line the same way.
const year = /(?<![\d./])(?:1[5-9]|20)\d{2}[a-z]?(?!\d)/u;
const identifier = /\b10\.\d{4,9}\/|https?:\/\/|\bISBN\b/iu;
// "vol.", "p." and "no." count only before a number, so an initial "P." does not.
const secondMarker =
  /\b10\.\d{4,9}\/|https?:\/\/|\d\s*[–-]\s*\d|\p{L}:\s*\p{Lu}|\b(?:vol|pp?|no)\.\s*\d|\d\(\d+\)/iu;

/** Year, DOI, URL or ISBN: some bibliographic evidence. */
export const weakEvidence = (text: string) =>
  year.test(text) || identifier.test(text);

/** A year plus a second marker (pages, volume, publisher) or an identifier. */
export const strongEvidence = (text: string) =>
  identifier.test(text) || (year.test(text) && secondMarker.test(text));

/** A line that opens an entry by its author, label or corporate-author form. */
export function entryStart(line: string) {
  // "Annals of Invented Studies, vol. 6, ..." is a journal line, not an author.
  if (/^[^,]+,\s*(?:vol|no|pp)\./iu.test(line)) return false;
  return (
    /^(?:\[\d+\]|\(\d+\)|\d+[.)])\s+\S/u.test(line) ||
    /^[\p{L}\p{M}’' -]+,\s*(?:\p{Lu}\.|[\p{L}\p{M}’' -]+[,.])/u.test(line) ||
    // IEEE-like: "A. B. Family," / "A. B. Family et al.," / "A. Family and B. Other,"
    /^(?:\p{Lu}\.\s*)+[\p{L}\p{M}’' -]+?(?:,|\s+et al\.|\s+(?:and|&|und)\s+\p{Lu}\.)/u.test(
      line,
    ) ||
    // Vancouver-like: "Family AB," / "Family AB."
    /^[\p{L}\p{M}’' -]+ \p{Lu}{1,4}[.,]/u.test(line) ||
    // Author-year without punctuation after the initials: "Family AB (2019)".
    /^[\p{L}\p{M}’' -]+ \p{Lu}{1,4}(?:,\s*[\p{L}\p{M}’' -]+ \p{Lu}{1,4})*\s+\((?:[12]\d{3}|n\.d\.)/u.test(
      line,
    ) ||
    // ISO 690 family name in capitals before the given name:
    // "MARLOWE, Quentin; ODUYA, Rahel, 2001." / "VAN FALK, Ines W.".
    /^(?:\p{Lu}{1,4}\s+)*\p{Lu}[\p{Lu}\p{M}’'-]{2,},\s+\p{Lu}\p{Ll}/u.test(
      line,
    ) ||
    // Corporate author in capitals followed by the year.
    /^\p{Lu}[\p{Lu}\p{M}’' &.-]{3,},\s*\(?[12]\d{3}/u.test(line)
  );
}
/** True when the text ends mid-sentence, so the next line is a wrapped tail. */
export function unfinished(text: string) {
  // A link that ends on a hyphen was cut there by a line break.
  if (
    /(?:10\.\d{4,9}\/\S+|https?:\/\/\S+)(?<!-)$|\d\s*[–-]\s*\d+$/iu.test(text)
  )
    return false;
  // A closing year or "Month day, year" ends an entry that has no final full stop.
  if (/(?<![\d./])(?:1[5-9]|20)\d{2}[a-z]?\)?$/u.test(text)) return false;
  return (
    !/[.!?)\]"”'’]$/u.test(text) ||
    // A title closed after a comma ("...district,") is followed by its source.
    /[,;:]["”'’]$/u.test(text) ||
    /(?:^|[\s(.])\p{Lu}\.$/u.test(text) ||
    /\b(?:pp?|vols?|nos?|eds?|al|ca|cf)\.$/iu.test(text) ||
    // "In: Xiang T (eds)" — the title of the book follows.
    /\((?:eds?|hrsg|ed)\.?\)$/iu.test(text)
  );
}

/** A tail that only ever continues the entry before it. */
export const knownTail = (text: string) =>
  /^(?:https?:\/\/|doi:|In:|In\s+(?:\p{Lu}\.\s*)+\p{L}|Journal\b|Proceedings\b|pp?\.\s*\d|S\.\s*\d|(?:1[5-9]|20)\d{2};\s*\d+(?:\(\d+\))?:)/iu.test(
    text,
  ) ||
  // "Leipzig: Harbourline Press." — a place and publisher on a line of their own.
  /^\p{Lu}[\p{L}\p{M}’' .-]{1,40}:\s*\p{Lu}[^.:;]{1,60}(?:,\s*(?:pp?|S)\.\s*[\d–-]+)?\.?$/u.test(
    text,
  );

/**
 * A publisher name alone on a line after a chapter entry that already ends with
 * its page range ("... (pp. 208–216)."): a page break separated the two.
 */
export const barePublisher = (entry: string, line: string) =>
  /\(pp?\.\s*[\d–-]+\)\.$/u.test(entry) &&
  /^\p{Lu}[\p{L}\p{M}’' &.-]{2,50}\.$/u.test(line);

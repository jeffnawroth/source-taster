// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  candidateLanguage,
  langAttribute,
  recordLanguage,
  referenceLanguage,
} from "../src/text-language.ts";

test("a Cyrillic Reference is marked as undetermined Cyrillic, never as a named language", () => {
  assert.equal(
    referenceLanguage(
      "Иванов, И. И. (2020). Проверка источников. Вестник науки, 5, 11–12.",
    ),
    "und-Cyrl",
  );
});

test("clear scripts name their language and CJK is told apart by kana", () => {
  assert.equal(referenceLanguage("Παπαδόπουλος, Γ. (2019). Μελέτη."), "el");
  assert.equal(referenceLanguage("김민수 (2018). 참고문헌 확인."), "ko");
  assert.equal(referenceLanguage("田中太郎 (2017). 文献の確認について."), "ja");
  assert.equal(referenceLanguage("王小明 (2016). 文献核查研究."), "und-Hani");
  assert.equal(referenceLanguage("כהן, ד. (2015). בדיקת מקורות."), "he");
  assert.equal(
    referenceLanguage("محمد، أ. (2014). التحقق من المصادر."),
    "und-Arab",
  );
});

test("Latin-script, mixed and empty text stays unmarked", () => {
  assert.equal(
    referenceLanguage("Müller, A. (2021). Quellen prüfen."),
    undefined,
  );
  assert.equal(
    referenceLanguage("Dupont, J. (2020). Vérifier les sources."),
    undefined,
  );
  // A Cyrillic term inside a mostly Latin Reference does not mark the whole text.
  assert.equal(
    referenceLanguage("Smith, J. (2020). On the word «Кириллица» in indexing."),
    undefined,
  );
  assert.equal(referenceLanguage("2020, 11–12"), undefined);
  assert.equal(referenceLanguage(""), undefined);
  assert.equal(referenceLanguage(undefined), undefined);
});

test("URLs and DOIs do not decide the language of the text around them", () => {
  assert.equal(
    referenceLanguage(
      "Петров, П. Название. https://doi.org/10.1038/nphys1170 doi:10.1000/abcdefghijklmnopqrstuvwxyz",
    ),
    "und-Cyrl",
  );
});

test("a record's language is read only from Crossref and OpenAlex and only when well formed", () => {
  assert.equal(
    recordLanguage({ source: "crossref", raw: { language: "de" } }),
    "de",
  );
  assert.equal(
    recordLanguage({ source: "openalex", raw: { language: "fr" } }),
    "fr",
  );
  assert.equal(
    recordLanguage({ source: "europepmc", raw: { language: "ger" } }),
    undefined,
  );
  assert.equal(
    recordLanguage({ source: "crossref", raw: { language: "not a tag" } }),
    undefined,
  );
  assert.equal(
    recordLanguage({ source: "crossref", raw: { language: 5 } }),
    undefined,
  );
  assert.equal(recordLanguage({ source: "crossref", raw: null }), undefined);
  assert.equal(recordLanguage({ source: "crossref" }), undefined);
});

test("a Candidate's language marks its own text when the script agrees with it", () => {
  const crossref = (language) => ({ source: "crossref", raw: { language } });
  assert.equal(candidateLanguage(crossref("en"), "Measured measurement"), "en");
  assert.equal(candidateLanguage(crossref("ru"), "Проверка источников"), "ru");
  assert.equal(candidateLanguage(crossref("ja"), "文献の確認"), "ja");
  // The record says English, the title is Cyrillic: the script is all that is known.
  assert.equal(
    candidateLanguage(crossref("en"), "Проверка источников"),
    "und-Cyrl",
  );
  // The record says Russian, the title is transliterated: no claim is made.
  assert.equal(
    candidateLanguage(crossref("ru"), "Proverka istochnikov"),
    undefined,
  );
  // No stated language: a Latin title stays unmarked, a Greek one is Greek.
  assert.equal(
    candidateLanguage({ source: "crossref", raw: {} }, "Measured"),
    undefined,
  );
  assert.equal(
    candidateLanguage({ source: "crossref", raw: {} }, "Μελέτη"),
    "el",
  );
  assert.equal(candidateLanguage(crossref("en"), undefined), undefined);
});

test("langAttribute spreads nothing when the language is unknown", () => {
  assert.deepEqual(langAttribute(undefined), {});
  assert.deepEqual(langAttribute("el"), { lang: "el" });
});

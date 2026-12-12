// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "../src/structuring.ts";

const parser = createParser();

function parse(text: string) {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1);
  const reference = references[0]!;
  for (const { raw, span } of Object.values(reference.fieldSources)) {
    assert.ok(span);
    assert.equal(text.slice(span.start, span.end), raw);
  }
  return reference.csl;
}

test("IEEE single-page citations retain the page and year before a DOI", () => {
  const csl = parse(
    '[1] E. Finn, "Flow over a shallow bed," River Studies, vol. 14, p. 6, 2019, doi: 10.1234/river.',
  );
  assert.equal(csl.page, "6");
  assert.deepEqual(csl.issued, { literal: "2019" });
});

test("Oxford article details can use a year-shaped volume and a trailing DOI", () => {
  const csl = parse(
    "Finn, E., ‘Flow over a shallow bed’, River Studies, 2019/2 (2019), 6–9, https://doi.org/10.1234/river.",
  );
  assert.equal(csl.page, "6–9");
  assert.equal(csl.issue, "2");
  assert.equal(csl.volume, "2019");
});

test("Oxford et al. leaves the first author and the rest of the citation available", () => {
  const csl = parse(
    "Finn, E., et al., ‘Flow over a shallow bed’, River Studies, 14 (2019), 6–9, https://doi.org/10.1234/river.",
  );
  assert.equal(csl.title, "Flow over a shallow bed");
  assert.deepEqual(csl.author, [{ family: "Finn", given: "E." }]);
  assert.equal(csl.page, "6–9");
});

test("Vancouver retains a quotation followed by the rest of the title", () => {
  const csl = parse(
    "Finn E. ‘The river has a memory’: Flow over a shallow bed. River Studies. 2019;14(2):6–9. doi:10.1234/river",
  );
  assert.equal(csl.title, "‘The river has a memory’: Flow over a shallow bed");
  assert.equal(csl["container-title"], "River Studies");
});

test("MLA extracts an inverted first author and an initial-first coauthor", () => {
  const csl = parse(
    "Finn, E. J., and M. N. Moss. “Flow over a shallow bed.” River Studies, vol. 14, no. 2, 2019, pp. 6–9, https://doi.org/10.1234/river.",
  );
  assert.equal(csl.title, "Flow over a shallow bed");
  assert.deepEqual(csl.author, [
    { family: "Finn", given: "E. J." },
    { family: "Moss", given: "M. N." },
  ]);
});

test("IEEE chapter citations retain the container, publisher and year", () => {
  const csl = parse(
    '[1] E. Finn, "Flow over a shallow bed," in Rivers and Lakes, Field Press, 2019, pp. 6–9. doi: 10.1234/river.',
  );
  assert.equal(csl.type, "chapter");
  assert.equal(csl["container-title"], "Rivers and Lakes");
  assert.equal(csl.publisher, "Field Press");
  assert.deepEqual(csl.issued, { literal: "2019" });
  assert.equal(csl.page, "6–9");
});

test("APA editor and page markers identify the chapter container", () => {
  const csl = parse(
    "Finn, E. (2019). Flow over a shallow bed. In N. Moss (Ed.), Rivers and Lakes (pp. 6–9). Field Press.",
  );
  assert.equal(csl.type, "chapter");
  assert.equal(csl["container-title"], "Rivers and Lakes");
  assert.equal(csl.page, "6–9");
});

test("an explicit chapter marker requires a container", () => {
  const opening = "Finn E. Flow over a shallow bed.";
  assert.equal(
    parse(`${opening} In: Rivers and Lakes. Field Press; 2019:6-9.`).type,
    "chapter",
  );
  assert.equal(
    parse(`${opening} In: https://example.org/river`).type,
    undefined,
  );
});

test("DIN journal volume syntax takes the article route despite its In: marker", () => {
  const csl = parse(
    "Finn, Eve, 2019. Flow over a shallow bed. In: River Studies. Bd. 14, Nr. 2, S. 6–9.",
  );
  assert.equal(csl.type, "article");
  assert.equal(csl["container-title"], "River Studies");
});

test("a recognised publisher or ISBN supplies book evidence", () => {
  assert.equal(
    parse("Finn, E. (2019). Rivers and Lakes. Field Press.").type,
    "book",
  );
  assert.equal(parse("Rivers and Lakes. ISBN 978-0-306-40615-7").type, "book");
  assert.equal(
    parse("Rivers and Lakes. ISBN 978-0-306-40615-8").type,
    undefined,
  );
});

test("an abbreviated journal name still supplies article evidence", () => {
  const csl = parse(
    'E. Finn, "Flow over a shallow bed," J. River Stud., vol. 14, pp. 6–9, 2019.',
  );
  assert.equal(csl.type, "article");
  assert.equal(csl["container-title-short"], "J. River Stud.");
});

test("a URL and a marked access date identify a web page", () => {
  const opening =
    "Finn, E. (2019). Flow over a shallow bed. https://example.org/river.";
  assert.equal(parse(`${opening} Accessed 12 May 2024.`).type, "webpage");
  assert.equal(parse(`${opening} Abgerufen am 12.05.2024.`).type, "webpage");
  assert.equal(parse(opening).type, undefined);
  assert.equal(parse(`${opening} Accessed 2024.`).type, undefined);
  assert.equal(
    parse(
      "Flow over a shallow bed. https://doi.org/10.1234/river. Accessed May 12, 2024.",
    ).type,
    undefined,
  );
  assert.equal(
    parse(
      "Flow over a shallow bed. https://example.org/river. Accessed May 12, 2024.",
    ).issued,
    undefined,
  );
});

test("an early-date article with a single locator uses journal syntax", () => {
  const csl = parse(
    "Finn, Eve. 2019. Flow over a shallow bed. River Studies 14 (2): 12035. https://doi.org/10.1234/river.",
  );
  assert.equal(csl.type, "article");
  assert.equal(csl["container-title"], "River Studies");
  assert.equal(csl.page, "12035");
});

test("a link introduced by an availability label is not a publisher imprint", () => {
  const csl = parse(
    "Finn, E. (2019). Flow over a shallow bed. Available at: https://example.org/river.",
  );
  assert.equal(csl.publisher, undefined);
  assert.equal(csl.type, undefined);
});

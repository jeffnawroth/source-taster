// SPDX-License-Identifier: AGPL-3.0-or-later
// Constructed citations in common styles for the parser gaps of #392. No text
// here is taken from a measurement record.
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

test("an IEEE technical report keeps the year after its report number", () => {
  const csl = parse(
    '[9] M. Ito, "Flood risk mapping," Coastal Res. Inst., Tokyo, Japan, Tech. Rep. CRI-TR-12, 2016.',
  );
  assert.equal(csl.title, "Flood risk mapping");
  assert.deepEqual(csl.issued, { literal: "2016" });
});

test("an IEEE chapter after an editor keeps the year before its pages", () => {
  const csl = parse(
    '[11] H. Varga, "Grid-aware scheduling," in Energy Systems Handbook, 2nd ed., O. Lind, Ed. Cham, Switzerland: Springer, 2019, pp. 201–230.',
  );
  assert.deepEqual(csl.issued, { literal: "2019" });
  assert.equal(csl.publisher, undefined);
});

test("a Vancouver presentation keeps the year of its event", () => {
  const csl = parse(
    "Okafor N, Lind P. Sleep timing in shift nurses. Abstract presented at: Nordic Sleep Congress; May 4–6, 2019; Oslo, Norway.",
  );
  assert.equal(csl.title, "Sleep timing in shift nurses");
  assert.deepEqual(csl.issued, { literal: "2019" });
});

test("a year-shaped page range is never read as the year", () => {
  const csl = parse(
    '[6] L. Chen and R. Patel, "Sparse radar imaging," in Proc. Int. Conf. Signal Process., Vienna, Austria, 2018, pp. 1077–1082.',
  );
  assert.deepEqual(csl.issued, { literal: "2018" });
});

test("a year-shaped page, volume or report number alone gives no year", () => {
  for (const text of [
    '[3] K. Berg, "Ice sheet dynamics," Polar Notes, vol. 1998, p. 1203.',
    '[3] K. Berg, "Ice sheet dynamics," Polar Inst., Oslo, Norway, Report No. 2015.',
    '[3] K. Berg, "Ice sheet dynamics," Polar Notes, pp. 1203–1211.',
  ]) {
    const { references } = parser.structure(text);
    assert.equal(references[0]?.csl.issued, undefined, text);
  }
});

test("a year inside the title is still not the publication year", () => {
  const { references } = parser.structure(
    '[3] K. Berg, "The 1998 ice storm revisited," Polar Notes, Oslo, Norway.',
  );
  assert.equal(references[0]?.csl.title, "The 1998 ice storm revisited");
  assert.equal(references[0]?.csl.issued, undefined);
});

test("an access date is not the publication year", () => {
  const { references } = parser.structure(
    '[3] K. Berg, "Ice sheet dynamics," Polar Notes. Accessed: May 1, 2022. [Online]. Available: https://example.org/ice',
  );
  assert.equal(references[0]?.csl.issued, undefined);
});

test("Chicago with German low-high quotes keeps author, title and year", () => {
  const csl = parse(
    "Hartmann, Lena. „Stadtklima im Wandel.“ Geografische Rundschau 61, no. 2 (2018): 22–29.",
  );
  assert.deepEqual(csl.author, [{ family: "Hartmann", given: "Lena" }]);
  assert.equal(csl.title, "Stadtklima im Wandel");
  assert.deepEqual(csl.issued, { literal: "2018" });
});

test("MLA with German low-high quotes keeps author, title and journal", () => {
  const csl = parse(
    "Hartmann, Lena. „Stadtklima im Wandel.“ Geografische Rundschau, vol. 61, no. 2, 2018, pp. 22–29.",
  );
  assert.deepEqual(csl.author, [{ family: "Hartmann", given: "Lena" }]);
  assert.equal(csl.title, "Stadtklima im Wandel");
  assert.equal(csl["container-title"], "Geografische Rundschau");
  assert.deepEqual(csl.issued, { literal: "2018" });
});

test("IEEE with German low-high quotes keeps the title, journal and year", () => {
  const csl = parse(
    "[5] L. Hartmann, „Stadtklima im Wandel,“ Geogr. Rundsch., vol. 61, no. 2, pp. 22–29, 2018.",
  );
  assert.deepEqual(csl.author, [{ family: "Hartmann", given: "L." }]);
  assert.equal(csl.title, "Stadtklima im Wandel");
  assert.equal(csl["container-title"], "Geogr. Rundsch.");
  assert.equal(csl.page, "22–29");
  assert.deepEqual(csl.issued, { literal: "2018" });
});

test("DIN 1505 with German low-high quotes keeps author, title and year", () => {
  const csl = parse(
    "Hartmann, L., „Stadtklima im Wandel“, Geografische Rundschau, 61 (2018), 22–29.",
  );
  assert.deepEqual(csl.author, [{ family: "Hartmann", given: "L." }]);
  assert.equal(csl.title, "Stadtklima im Wandel");
  assert.deepEqual(csl.issued, { literal: "2018" });
});

test("English curly quotes still close on the right double quote", () => {
  const csl = parse(
    "Hartmann, Lena. “Urban climate in change.” Geographical Review, vol. 61, no. 2, 2018, pp. 22–29.",
  );
  assert.equal(csl.title, "Urban climate in change");
});

test("a German low-high quote inside a plain title is not a title", () => {
  const csl = parse(
    "Hartmann, L. (2018). Das „Klima“ der Stadt. Geografische Rundschau, 61(2), 22–29.",
  );
  assert.equal(csl.title, "Das „Klima“ der Stadt");
  assert.equal(csl["container-title"], "Geografische Rundschau");
});

test("IEEE authors joined by und are split into persons", () => {
  const csl = parse(
    '[4] P. Novak und T. Weiss, "Robust control of small drones," IEEE Trans. Robot., vol. 9, no. 1, pp. 1–9, 2020.',
  );
  assert.deepEqual(csl.author, [
    { family: "Novak", given: "P." },
    { family: "Weiss", given: "T." },
  ]);
  assert.equal(csl.title, "Robust control of small drones");
  assert.equal(csl.volume, "9");
  assert.deepEqual(csl.issued, { literal: "2020" });
});

test("Chicago authors joined by und with German quotes keep both persons", () => {
  const csl = parse(
    "Novak, Petra, und Tom Weiss. „Drohnen im Einsatz.“ Technik heute 9, Nr. 1 (2020): 1–9.",
  );
  assert.equal(csl.title, "Drohnen im Einsatz");
  assert.deepEqual(csl.issued, { literal: "2020" });
  assert.equal(csl.author?.length, 2);
  assert.deepEqual(csl.author?.[0], { family: "Novak", given: "Petra" });
});

test("und inside a title never becomes an author separator", () => {
  const csl = parse(
    "Weiss, T. (2020). Wasser und Boden im Wandel. Technik heute, 9(1), 1–9.",
  );
  assert.deepEqual(csl.author, [{ family: "Weiss", given: "T." }]);
  assert.equal(csl.title, "Wasser und Boden im Wandel");
});

test("an APA date with a day range keeps author, title and date", () => {
  const csl = parse(
    "Moreau, C. (2021, March 3–5). Soil carbon in alpine meadows [Paper presentation]. Alpine Ecology Meeting, Grenoble, France.",
  );
  assert.deepEqual(csl.author, [{ family: "Moreau", given: "C." }]);
  assert.equal(csl.title, "Soil carbon in alpine meadows [Paper presentation]");
  assert.deepEqual(csl.issued, { literal: "2021, March 3–5" });
  assert.equal(csl.type, "paper-conference");
});

test("an APA date with a single day keeps author and title", () => {
  const csl = parse(
    "Moreau, C. (2021, March 3). Soil carbon in alpine meadows. Alpine News.",
  );
  assert.deepEqual(csl.author, [{ family: "Moreau", given: "C." }]);
  assert.equal(csl.title, "Soil carbon in alpine meadows");
  assert.deepEqual(csl.issued, { literal: "2021, March 3" });
});

test("an IEEE journal ending in month and year keeps its journal details", () => {
  const csl = parse(
    '[2] A. Ruiz, "Thermal drift in MEMS gyroscopes," IEEE Sens. J., vol. 14, no. 6, pp. 1203–1211, Jun. 2014.',
  );
  assert.equal(csl["container-title-short"], "IEEE Sens. J.");
  assert.equal(csl.volume, "14");
  assert.equal(csl.issue, "6");
  assert.equal(csl.page, "1203–1211");
  assert.deepEqual(csl.issued, { literal: "2014" });
  assert.equal(csl.type, "article-journal");
});

test("IEEE proceedings keep the proceedings, year and pages but no place as publisher", () => {
  for (const text of [
    '[6] L. Chen and R. Patel, "Sparse radar imaging," in Proc. Int. Conf. Signal Process., Vienna, Austria, 2018, pp. 77–82.',
    '[6] L. Chen and R. Patel, "Sparse radar imaging," in Proc. Int. Conf. Signal Process., Vienna, May 2018, pp. 77–82.',
  ]) {
    const csl = parse(text);
    assert.equal(
      csl["container-title"],
      "Proc. Int. Conf. Signal Process.",
      text,
    );
    assert.deepEqual(csl.issued, { literal: "2018" }, text);
    assert.equal(csl.page, "77–82", text);
    assert.equal(csl.publisher, undefined, text);
    assert.equal(csl["publisher-place"], undefined, text);
    assert.equal(csl.type, "paper-conference", text);
  }
});

test("an ACS chapter with pages after the year keeps its book details", () => {
  for (const [text, container, publisher, place] of [
    [
      "Keller, B.; Roth, S. Proteinfaltung im Modell. In Biochemie heute; Weber, U., Hrsg.; Thieme: Stuttgart, 2017; S. 101–120.",
      "Biochemie heute",
      "Thieme",
      "Stuttgart",
    ],
    [
      "Keller, B.; Roth, S. Protein folding in models. In Modern Biochemistry; Weber, U., Ed.; Wiley: Hoboken, NJ, 2017; pp 101–120.",
      "Modern Biochemistry",
      "Wiley",
      "Hoboken, NJ",
    ],
  ] as const) {
    const csl = parse(text);
    assert.deepEqual(
      csl.author,
      [
        { family: "Keller", given: "B." },
        { family: "Roth", given: "S." },
      ],
      text,
    );
    assert.equal(csl["container-title"], container, text);
    assert.equal(csl.publisher, publisher, text);
    assert.equal(csl["publisher-place"], place, text);
    assert.deepEqual(csl.issued, { literal: "2017" }, text);
    assert.equal(csl.page, "101–120", text);
    assert.equal(csl.type, "chapter", text);
  }
});

test("an ACS book without pages is unchanged", () => {
  const csl = parse(
    "Keller, B.; Roth, S. Protein Folding in Models; Wiley: Hoboken, 2017.",
  );
  assert.equal(csl.title, "Protein Folding in Models");
  assert.equal(csl.publisher, "Wiley");
  assert.deepEqual(csl.issued, { literal: "2017" });
  assert.equal(csl.type, "book");
});

test("an AMA organisation author opens a web page or journal entry", () => {
  const web = parse(
    "Northern Coast Water Network. Annual drought outlook. Published March 2, 2021. Accessed May 1, 2022. https://example.org/outlook",
  );
  assert.deepEqual(web.author, [{ literal: "Northern Coast Water Network" }]);
  assert.equal(web.title, "Annual drought outlook");
  assert.deepEqual(web.issued, { literal: "2021" });
  assert.equal(web.URL, "https://example.org/outlook");

  const journal = parse(
    "World Health Organization. Global health report. Bull Health Policy. 2020;98(3):45-67.",
  );
  assert.deepEqual(journal.author, [{ literal: "World Health Organization" }]);
  assert.equal(journal.title, "Global health report");
  assert.equal(journal["container-title"], "Bull Health Policy");
  assert.deepEqual(journal.issued, { literal: "2020" });
  assert.equal(journal.page, "45-67");

  const german = parse(
    "Bundesamt für Gewässerkunde. Hochwasserbericht 2020. Veröffentlicht 2021. https://example.org/bericht",
  );
  assert.deepEqual(german.author, [{ literal: "Bundesamt für Gewässerkunde" }]);
  assert.equal(german.title, "Hochwasserbericht 2020");
  assert.deepEqual(german.issued, { literal: "2021" });
});

test("a title-first entry never turns its title into an author", () => {
  for (const text of [
    "Annual drought outlook. Northern Coast Water Network; 2021. https://example.org/outlook",
    "Graph neural networks for flood agencies. Hydrol Rev. 2020;12(3):45-67.",
    "Deep Learning for Water. Hydrol Rev. 2020;12(3):45-67.",
  ]) {
    const { references } = parser.structure(text);
    assert.equal(references[0]?.csl.author, undefined, text);
  }
});

test("cited and updated dates are not the publication year", () => {
  for (const text of [
    "Okafor N, Lind P. Sleep timing in shift nurses [Internet]. Oslo: Nordic Press [cited 2022 May 1]. Available from: https://example.org/sleep",
    "Okafor N, Lind P. Sleep timing in shift nurses. Nordic Sleep Network. Updated Jan. 3, 2022. https://example.org/sleep",
  ]) {
    const { references } = parser.structure(text);
    assert.equal(references[0]?.csl.issued, undefined, text);
  }
  const csl = parse(
    "Okafor N, Lind P. Sleep timing in shift nurses [Internet]. Oslo: Nordic Press; 2020 [cited 2022 May 1]. Available from: https://example.org/sleep",
  );
  assert.deepEqual(csl.issued, { literal: "2020" });
});

test("a one-per-line list of these forms keeps one Reference per line", () => {
  const lines = [
    "Hartmann, Lena. „Stadtklima im Wandel.“ Geografische Rundschau 61, no. 2 (2018): 22–29.",
    "Moreau, C. (2021, March 3–5). Soil carbon in alpine meadows [Paper presentation]. Alpine Ecology Meeting, Grenoble, France.",
    "Northern Coast Water Network. Annual drought outlook. Published March 2, 2021. Accessed May 1, 2022. https://example.org/outlook",
    "Keller, B.; Roth, S. Proteinfaltung im Modell. In Biochemie heute; Weber, U., Hrsg.; Thieme: Stuttgart, 2017; S. 101–120.",
    '[4] P. Novak und T. Weiss, "Robust control of small drones," IEEE Trans. Robot., vol. 9, no. 1, pp. 1–9, 2020.',
  ];
  for (const separator of ["\n", "\n\n"]) {
    const { references, rejected } = parser.structure(lines.join(separator));
    assert.equal(references.length, lines.length);
    assert.equal(rejected.length, 0);
  }
});

test("two different free years after the title give no year", () => {
  for (const text of [
    "[1] J. Doe, “A safe title,” uncertain tail 2020 or 2021.",
    '[9] M. Ito, "Flood risk mapping," Coastal Res. Inst., Tokyo, Japan, Tech. Rep. CRI-TR-12, 2016. Reprinted 2019.',
  ]) {
    const { references } = parser.structure(text);
    assert.equal(references[0]?.csl.issued, undefined, text);
  }
});

test("a Chicago journal tail is read as a journal, never as an imprint", () => {
  for (const text of [
    "Müller, Hans, und Anna Klein. „Titel hier.“ Zeitschrift 3 (2001): 5–9.",
    "Müller, Hans. “Title here.” Journal of Things 3, no. 2 (2001): 5–9.",
  ]) {
    const csl = parse(text);
    assert.equal(csl.publisher, undefined, text);
    assert.equal(csl["publisher-place"], undefined, text);
    assert.deepEqual(csl.issued, { literal: "2001" }, text);
    assert.equal(csl.page, "5–9", text);
    assert.equal(csl.volume, "3", text);
    assert.equal(csl.type, "article-journal", text);
  }
});

test("an institution word opening a title never makes the title an author", () => {
  for (const text of [
    "Foundation Design Methods. Wiley, 2010.",
    "Center Parcs Holiday Guide. Tourist Office 2015. Leaflet.",
    "Network Science Basics. Graduate Texts. Springer, 2016.",
    "Global Water Network. Annual drought outlook.",
  ]) {
    const { references } = parser.structure(text);
    assert.equal(references[0]?.csl.author, undefined, text);
  }
});

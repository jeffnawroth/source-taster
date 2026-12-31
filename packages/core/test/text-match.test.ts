// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
// #535: what the printed text says about one record, detail by detail.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StructuredReference } from "../src/structuring.ts";
import {
  authorsPrinted,
  blocksNotFound,
  matchText,
  printed,
  wordingOf,
} from "../src/text-match.ts";
import {
  article,
  articleRecord,
  parse,
  verify,
  type Found,
} from "./support/text-verification.ts";

const match = (
  text: string,
  { raw = {}, ...csl }: Found = articleRecord,
  fields: Parameters<typeof printed>[1] = {},
) =>
  matchText(printed(text, fields), {
    id: "x",
    source: "crossref",
    origin: "combined",
    retrievedAt: "",
    raw,
    csl,
  });
/** The Verdict of a Reference whose work Crossref lists. */
async function judged(text: string, record: Found = articleRecord) {
  const { result, deviating } = await verify(parse(text), {
    crossref: [record],
  });
  return `${result.verdict}: ${deviating.join()}`;
}
const correct = "correct: ";
const deviates = (...fields: string[]) =>
  `exists-with-deviations: ${fields.join()}`;
const inJournal = (name: string) =>
  article.replace("Journal of Invented Materials", name);
/** DIN 1505 and Nature print no mark that lets the parser find the title. */
const din =
  "ALPHASON, Berta, und BETAMANN, Carl. Synthetic lattice growth under slow cooling. Journal of Invented Materials. 2019, 14(3), 201-219.";
const nature =
  "Alphason, B. & Betamann, C. Synthetic lattice growth under slow cooling. J. Inv. Mater. 14, 201–219 (2019).";

await test("the usual styles of one work are Correct", async () => {
  for (const text of [
    article,
    din,
    nature,
    inJournal("J. Inv. Mater."),
    "B. Alphason and C. Betamann, “Synthetic lattice growth under slow cooling,” J. Inv. Mater., vol. 14, no. 3, pp. 201–219, 2019.",
    "Alphason B, Betamann C. Synthetic lattice growth under slow cooling. J Inv Mater. 2019;14(3):201-19.",
    "Alphason, B.; Betamann, C. Synthetic lattice growth under slow cooling. J. Inv. Mater. 2019, 14, 201–219.",
    "Alphason, B., Betamann, C.: Synthetic lattice growth under slow cooling. In: Journal of Invented Materials 14 (2019), Nr. 3, S. 201–219.",
    article.replace("under slow cooling", "un-\nder slow cooling"),
  ])
    assert.equal(await judged(text), correct, text);
});

await test("every year that Crossref gives for the work agrees", () => {
  const dated = (year: number) => ({ "date-parts": [[year]] });
  const record: Found = {
    ...articleRecord,
    raw: {
      issued: dated(2019),
      "published-online": dated(2018),
      "published-print": dated(2020),
    },
  };
  for (const year of ["2018", "2019", "2020"])
    assert.equal(
      match(article.replace("2019", year), record).details.issued,
      "agrees",
      year,
    );
  assert.equal(
    match(article.replace("2019", "2021"), record).details.issued,
    "differs",
  );
});

await test("a journal agrees under each of its recorded names", async () => {
  const record: Found = {
    ...articleRecord,
    raw: {
      "container-title": ["Journal of Invented Materials", "Laternenblatt"],
      "short-container-title": ["Lampenrundschau"],
    },
  };
  for (const name of ["Lampenrundschau", "Laternenblatt"])
    assert.equal(await judged(inJournal(name), record), correct);
  assert.equal(
    await judged(inJournal("Lampenrundschau")),
    deviates("container-title"),
  );
});

await test("a journal's name is no part of another journal's name", async () => {
  for (const [named, recorded] of [
    ["Lantern Advances", "Lantern"],
    ["Advanced Lantern Materials", "Lantern Materials"],
    ["Crystals", "Cell"],
    ["Cognition", "C"],
    ["C", "Cognition"],
    ["Annals of Lamp Physics", "Journal of Invented Materials"],
    ["Journal of Invented Metals", "Journal of Invented Materials"],
  ] as const)
    for (const text of [inJournal(named), din, nature].map((t) =>
      t
        .replace("Journal of Invented Materials", named)
        .replace("J. Inv. Mater.", named),
    ))
      assert.equal(
        await judged(text, { ...articleRecord, "container-title": recorded }),
        deviates("container-title"),
        `${text} | ${recorded}`,
      );
});

await test("a longer short name is another journal", async () => {
  const record: Found = {
    ...articleRecord,
    raw: {
      "container-title": ["Journal of Invented Materials"],
      "short-container-title": ["J. Inv. Mater."],
    },
  };
  assert.equal(await judged(nature, record), correct);
  for (const name of ["J. Inv. Mater. Lett.", "Eur. J. Inv. Mater."])
    assert.equal(
      await judged(nature.replace("J. Inv. Mater.", name), record),
      deviates("container-title"),
      name,
    );
  // The letter of a section names its own journal.
  const section = (letter: string): Found => ({
    ...articleRecord,
    "container-title": `Transactions of the Lantern Society ${letter}`,
  });
  const cited = nature.replace("J. Inv. Mater.", "Trans. Lantern Soc. A");
  assert.equal(await judged(cited, section("A")), correct);
  assert.equal(await judged(cited, section("B")), deviates("container-title"));
  assert.equal(
    await judged(cited.replace("Soc. A", "Soc. D"), section("C")),
    deviates("container-title"),
  );
  assert.equal(
    await judged(
      "6) B. Alphason and C. Betamann : Nucl. Lamp. and Meth. B, 14 (2019) 201.",
      {
        ...articleRecord,
        "container-title":
          "Nuclear Lamps and Methods in Lantern Research Section B: Lamps",
      },
    ),
    correct,
  );
});

await test("a wrong journal is seen although the parser reads none", async () => {
  // Volume and issue in the words of the Chicago style.
  const chicago =
    "Alphason, Berta, and Carl Betamann. “Synthetic lattice growth under slow cooling.” Journal of Invented Materials 14, no. 3 (2019): 201–219.";
  assert.equal(await judged(chicago), correct);
  assert.equal(match(chicago).details.volume, "agrees");
  assert.equal(
    match(
      "Alphason B, Betamann C. Synthetic lattice growth under slow cooling. Lampenrundschau 14, no. 3 (2019)",
    ).details["container-title"],
    "differs",
  );
  for (const text of [chicago, din, nature])
    assert.equal(
      await judged(
        text
          .replace("Journal of Invented Materials", "Lampenrundschau")
          .replace("J. Inv. Mater.", "Lampenrundschau"),
      ),
      deviates("container-title"),
      text,
    );
  assert.equal(
    await judged(chicago.replace("14, no. 3", "17, no. 3")),
    deviates("volume"),
  );
  assert.equal(
    await judged(chicago.replace("no. 3", "no. 5")),
    deviates("issue"),
  );
});

await test("an issue's number is no page, an article's number is one", () => {
  const cited =
    "Alphason, B., Betamann, C.: Synthetic lattice growth under slow cooling. Journal of Invented Materials 14, no. 2 (2019)";
  assert.equal(
    match(cited, { ...articleRecord, page: "2" }).details.page,
    "open",
  );
  assert.equal(
    match(cited.replace("no. 2", "no. 10452"), {
      ...articleRecord,
      page: "10452",
    }).details.page,
    "agrees",
  );
});

await test("a journal agrees in its shortened forms", async () => {
  for (const [named, recorded] of [
    ["PNAS", "Proceedings of the National Academy of Sciences"],
    [
      "Proceedings of the National Academy of Sciences",
      "Proceedings of the National Academy of Sciences of the United States of America",
    ],
    ["Gut", "Gut"],
    ["BMJ", "BMJ"],
    ["Lamps & Lanterns", "Lamps and Lanterns"],
    ["BioLamps", "Bio-Lamps"],
    ["Lantern Physics D", "Lantern Physics D: Applied Lanterns"],
  ] as const)
    for (const text of [
      inJournal(named),
      din.replace("Journal of Invented Materials", named),
    ])
      assert.equal(
        await judged(text, { ...articleRecord, "container-title": recorded }),
        correct,
        text,
      );
  // An author's initial is no journal.
  assert.equal(
    await judged(din.replace("BETAMANN, Carl", "BETAMANN, C."), {
      ...articleRecord,
      "container-title": "C",
    }),
    deviates("container-title"),
  );
});

await test("a citation without a title agrees by its other details", async () => {
  for (const text of [
    "B. Alphason, C. Betamann, J. Inv. Mater. 14 (2019) 201.",
    "Alphason, B., & Betamann, C. J. Inv. Mater. 2019, 14, 201–219.",
  ])
    assert.equal(await judged(text), correct, text);
});

await test("a conference agrees with and without its number", async () => {
  const paper = (container: string) =>
    `Alphason, B., & Betamann, C. (2019). Synthetic lattice growth under slow cooling. In ${container} (pp. 201–219).`;
  const { volume: _v, issue: _i, ...rest } = articleRecord;
  for (const [named, recorded] of [
    [
      "Proceedings of the Lantern Conference",
      "Proceedings of the 12th Lantern Conference",
    ],
    ["Lantern Conference", "2019 Lantern Conference"],
    ["Proceedings of the 2019 Lantern Conference", "Lantern Conference"],
  ] as const)
    assert.equal(
      await judged(paper(named), {
        ...rest,
        type: "paper-conference",
        "container-title": recorded,
      }),
      correct,
      named,
    );
});

await test("a wrong last page, volume or issue differs", () => {
  assert.equal(match(article).details.page, "agrees");
  assert.equal(
    match(article.replace("201–219", "201–239")).details.page,
    "differs",
  );
  // "201–19" is short for "201–219".
  assert.equal(
    match(article.replace("201–219", "201–19")).details.page,
    "agrees",
  );
  assert.equal(
    match(article.replace("14(3)", "14(5)")).details.issue,
    "differs",
  );
  assert.equal(
    match(article.replace("14(3)", "17(3)")).details.volume,
    "differs",
  );
  // The issue 14 is no volume 14.
  assert.equal(
    match(article.replace("14(3)", "13(14)")).details.volume,
    "differs",
  );
});

await test("an added, missing, swapped or replaced author deviates", async () => {
  for (const [authors, dinAuthors] of [
    [
      "Alphason, B., Betamann, C., & Wu, X.",
      "ALPHASON, Berta, BETAMANN, Carl und WU, Xi",
    ],
    [
      "Alphason, B., Li, Y., & Betamann, C.",
      "ALPHASON, Berta, LI, Yan und BETAMANN, Carl",
    ],
    [
      "Alphason, B., Betamann, C., & Zetaholm, E.",
      "ALPHASON, Berta, BETAMANN, Carl und ZETAHOLM, Emil",
    ],
    ["Alphason, B.", "ALPHASON, Berta"],
    ["Betamann, C., & Alphason, B.", "BETAMANN, Carl und ALPHASON, Berta"],
    ["Alphason, B., & Kappasen, C.", "ALPHASON, Berta und KAPPASEN, Carl"],
    ["Alphason, X., & Betamann, C.", "ALPHASON, Xaver und BETAMANN, Carl"],
    ["Alphason, B., & Betamann, Z.", "ALPHASON, Berta und BETAMANN, Zeno"],
  ] as const) {
    assert.equal(
      await judged(article.replace("Alphason, B., & Betamann, C.", authors)),
      deviates("author"),
      authors,
    );
    assert.equal(
      await judged(
        din.replace("ALPHASON, Berta, und BETAMANN, Carl", dinAuthors),
      ),
      deviates("author"),
      dinAuthors,
    );
  }
});

await test("authors agree in their usual shortened and spelled forms", async () => {
  const authors = (list: string) =>
    article.replace("Alphason, B., & Betamann, C.", list);
  for (const list of [
    "Alphason, B., et al.",
    "Alphason, B., et coll.",
    "Alphason, B., and colleagues",
    "Alphason, B., u. a.",
    "Alphason, B., Jr., & Betamann, C.",
  ])
    assert.equal(await judged(authors(list)), correct, list);
  assert.equal(
    await judged(authors("Betamann, C., et al.")),
    deviates("author"),
  );
  for (const [printedName, recorded] of [
    ["McLampson, B.", "Mc Lampson"],
    ["Mc Lampson, B.", "McLampson"],
    ["O'Lampson, B.", "O’Lampson"],
    ["Lampson, B. van der", "van der Lampson"],
    ["Muellerson, B.", "Müllerson"],
  ] as const)
    assert.equal(
      await judged(authors(printedName), {
        ...articleRecord,
        author: [{ family: recorded, given: "Berta" }],
      }),
      correct,
      printedName,
    );
  // The record takes the family name for the given name.
  const swapped = match(article, {
    ...articleRecord,
    author: [{ family: "Berta", given: "Alphason" }],
  });
  assert.equal(swapped.firstAuthor, true);
  assert.equal(
    authorsPrinted(printed("Roe, A., andR. Doe (2019)."), {
      type: "book",
      author: [{ family: "Zetaholm", given: "Emil" }],
    }),
    false,
  );
  // A style that spells out the names of a record with initials.
  for (const text of [
    din,
    article.replace(
      "Alphason, B., & Betamann, C.",
      "Alphason, Berta, & Betamann, Carl",
    ),
    article.replace(
      "Alphason, B., & Betamann, C.",
      "Alphason, Berta, and Carl Betamann",
    ),
  ])
    assert.equal(
      await judged(text, {
        ...articleRecord,
        author: [
          { family: "Alphason", given: "B." },
          { family: "Betamann", given: "C." },
        ],
      }),
      correct,
      text,
    );
  // "and" before a name is no given name "A…".
  assert.equal(
    await judged(
      "B. Alphason, and X. Betamann, “Synthetic lattice growth under slow cooling,” J. Inv. Mater., vol. 14, no. 3, pp. 201–219, 2019.",
      {
        ...articleRecord,
        author: [
          articleRecord.author![0]!,
          { family: "Betamann", given: "Anna" },
        ],
      },
    ),
    deviates("author"),
  );
  assert.match(
    wordingOf(parse(article.replace("& Betamann, C.", "andC. Betamann"))).text,
    /and C\. Betamann/u,
  );
});

await test("words added to, left out of or changed in a title deviate", async () => {
  for (const title of [
    "No synthetic lattice growth under slow cooling",
    "Synthetic lattice growth not under slow cooling",
    "Synthetic lattice growth under rapid cooling",
    "Synthetic lattice growth under very slow cooling",
    "Synthetic growth under slow cooling",
    "Synthetic lattice growth under slow cooling: Evidence from mice",
    "Synthetic lattice growth under slow cooling in rural mice",
  ])
    for (const text of [article, din, nature])
      assert.match(
        await judged(
          text.replace("Synthetic lattice growth under slow cooling", title),
        ),
        /^exists-with-deviations: title/u,
        `${title} in ${text}`,
      );
});

await test("a book is not the article that names its title", () => {
  const text =
    "Zetaholm, E. (2019). A review of the invented history of paper lanterns by E. Deltaberg. Lantern Review, 14(3), 201–219.";
  const book: Found = {
    type: "book",
    title: "The invented history of paper lanterns",
    author: [{ family: "Deltaberg", given: "Emil" }],
    issued: { literal: "2019" },
    raw: { type: "monograph" },
  };
  assert.equal(match(text, book).identified, false);
  assert.equal(
    match(text, { ...book, raw: { type: "journal-article" } }).identified,
    true,
  );
});

await test("a title without its author needs further printed details", () => {
  const other = { ...articleRecord, author: [{ family: "Zetaholm" }] };
  assert.equal(match(article, other).identified, true);
  assert.equal(
    match(article, { ...other, volume: "90", page: "7-9" }).identified,
    false,
  );
  // One replaced word is no misprint.
  const cited = article.replace("slow cooling", "slow heating");
  assert.equal(match(cited, { ...other, volume: "90" }).identified, false);
  assert.equal(
    match(article.replace("cooling", "coolling"), { ...other, volume: "90" })
      .identified,
    true,
  );
});

await test("a different work at the cited place leaves nothing open", () => {
  const there: Found = {
    ...articleRecord,
    title: "Migrating herons and the autonomy of ponds",
    author: [{ family: "Zetaholm", given: "Emil" }],
  };
  const open = (text: string, record: Found) => {
    const found = match(text, record, parse(text).csl);
    assert.equal(found.agreeing, 3, text);
    return blocksNotFound(found);
  };
  assert.equal(open(article, there), false);
  // It may still be the cited work.
  for (const [why, record] of Object.entries({
    "a printed author": { author: [...there.author!, { family: "Betamann" }] },
    "no title": { title: undefined },
    "no named author": { author: undefined },
    "an author in another script": { author: [{ family: "Цветков" }] },
    "a title in another script": {
      title: "Рост синтетических решёток при медленном охлаждении",
    },
    "a heading for a title": { title: "Correspondence" },
  }))
    assert.equal(open(article, { ...there, ...record }), true, why);
  // Without a printed title there is nothing to compare.
  for (const text of [
    "OMEGA Collaboration, J. Invented Mater. 14, 201 (2019).",
    "OMEGA Collaboration. J Invented Mater. 2019;14:201-19.",
    "Yu. Tsvetkov and V. Yakovlev, J. Invented Mater. 14, 201 (2019).",
    "B. Alphasen et al., J. Invented Mater. 14, 201 (2019).",
    "See Journal of Invented Materials 14, 201 (2019).",
  ])
    assert.equal(open(text, articleRecord), true, text);
});

await test("only a record that shares enough keeps a Reference open", () => {
  const similar: Found = {
    type: "article-journal",
    title: "Synthetic lattice growth under slow light",
    issued: { literal: "2019" },
    author: [{ family: "Zetaholm", given: "Emil" }],
  };
  const one = match(article, similar);
  assert.equal(one.near, true);
  assert.equal(one.agreeing, 1);
  assert.equal(blocksNotFound(one), false);
  assert.equal(
    blocksNotFound(
      match(article, { ...similar, volume: "14" }, parse(article).csl),
    ),
    true,
  );
  // The translated title of the same work, whose record gives no page.
  const { page: _, ...translated } = {
    ...articleRecord,
    title: "Gitterwachstum bei langsamer Abkühlung",
  };
  const context = match(article, translated);
  assert.equal(context.near, false);
  assert.equal(context.sameContext, true);
  assert.equal(blocksNotFound(context), true);
  assert.equal(
    match(article, { ...translated, "container-title": "Lamp Physics" })
      .sameContext,
    false,
  );
});

await test("the shape of the text decides whether it can be Not found", () => {
  const cases: [string, boolean][] = [
    // Newspapers and magazines, cited by their day.
    [
      "Deltaberg, E. Lanterns light the harbour. The Invented Times, March 12, 2018, pp. 4-5.",
      false,
    ],
    [
      "Deltaberg, E. (2018, March 12). Lanterns light the harbour. The Invented Times, 14(3), 4–5.",
      false,
    ],
    // A meeting or a magazine, cited by its month.
    [
      "Deltaberg, E. (2018, March). Lanterns light the harbour. Invented Lamps, 14(3), 4–5.",
      false,
    ],
    // "Marketing 47" is no day of March.
    [
      "Deltaberg, E. (2018). Lanterns light the harbour. Lantern Marketing 47(3), 201–219.",
      true,
    ],
    // Medical styles print the day of an article as well.
    [
      "Deltaberg E. Lanterns light the harbour. J Inv Mater. 2018 Mar 12;45:101-9.",
      true,
    ],
    // Standards and collections of decisions.
    [
      "DIN EN ISO 19011:2018-10, Leitfaden zur Auditierung von erfundenen Laternen.",
      false,
    ],
    [
      "Deltaberg, E. (1961). Lanternson und die Papiermacher. BVerfGE 12, 205, 210.",
      false,
    ],
    // GOST and Chinese citation styles.
    [
      "Deltaberg E. Lanterns light the harbour // Journal of Invented Materials. 2018. Vol. 14, no. 3. P. 201-219.",
      false,
    ],
    [
      "Deltaberg E. Lanterns light the harbour[J]. Journal of Invented Materials, 2018, 14(3): 201-219.",
      false,
    ],
    // A preprint that prints the numbers of a journal claims one.
    [
      "Deltaberg, E. Lanterns light the harbour. Preprint, 12, 2018, 101.",
      false,
    ],
    [
      "Deltaberg, E. Lanterns light the harbour. Lantern preprint, vol. 7, no. 5, 2018.",
      true,
    ],
    // Chapters of the styles that print a small "in" or none at all.
    [
      '[5] E. Deltaberg and A. Roe, "Lanterns light the harbour," in Handbook of Invented Lamps, B. Alphason, Ed. Hoboken, NJ, USA: Wiley, 2018, ch. 6, pp. 141–168.',
      true,
    ],
    [
      "Emil Deltaberg, „Laternen im Hafen“, in Berta Alphason (Hg.), Erfundene Lampen: Licht im Norden (Berlin: De Gruyter, 2018), S. 157–182, ISBN 978-3-16-148410-0.",
      true,
    ],
    [
      "Deltaberg, Emil. “Lanterns Light the Harbour.” Invented Lamps: Light after 1900, edited by Berta Alphason and Anna Roe, Routledge, 2018, pp. 145–166.",
      true,
    ],
    // A book with "in" in its title, an edited book and talks are none.
    [
      "Deltaberg, E. (2018). Lanterns in Europe, 1945–1990. Oxford University Press.",
      false,
    ],
    [
      "Deltaberg, Emil. “Lanterns” in Europe, 1945–1990. Oxford University Press, 2018.",
      false,
    ],
    [
      "Invented Lamps: Light after 1900, edited by Berta Alphason and Anna Roe, Routledge, 2018.",
      false,
    ],
    [
      "Deltaberg E, Roe A. Lanterns light the harbour. Abstract presented at: Invented Congress of Lamps; October 12-14, 2018; Lisbon, Portugal. Abstract 0417.",
      false,
    ],
    [
      "Deltaberg, E., & Roe, A. (2018, June 15–17). Lanterns light the harbour [Paper presentation]. Eighth Symposium on Invented Lamps, Utrecht, Netherlands.",
      false,
    ],
    [
      "Deltaberg, Emil, 'Lanterns Light the Harbour', paper presented at the Annual Conference of the Invented Lamp Society, Leeds, 4–7 July 2018.",
      false,
    ],
    ["Roe, A. (2019). Lamp. Gut, 12(3), 101.", false],
    [
      "Дельтаберг, Е. (2018). Фонари освещают гавань. Журнал материалов, 14(3), 201–219.",
      false,
    ],
  ];
  for (const [text, contribution] of cases)
    assert.equal(wordingOf(parse(text)).contribution, contribution, text);
});

await test("a work about a decision is no decision", async () => {
  for (const text of [
    "Deltaberg, E. (2018). Anmerkung zu BGH, Urteil vom 12. März 2018. Laternenrecht, 14(3), 201–219.",
    "Deltaberg, Emil. “Lanternson v. Papermaker, 410 U.S. 113, and its aftermath.” Lantern Law Review, vol. 14, no. 3, 2018, pp. 201–219.",
  ]) {
    const { asked } = await verify(parse(text));
    assert.ok(asked.length > 0, text);
  }
});

await test("a chapter agrees whose book title ends at a point", async () => {
  assert.equal(
    await judged(
      "Epsilonsen F. Invented glass blowing. In: Zetaholm G, editor. Handbook of synthetic crafts. Berlin: Imaginary Press; 2012. p. 33-58.",
      {
        type: "chapter",
        title: "Invented glass blowing",
        author: [{ family: "Epsilonsen", given: "Frida" }],
        "container-title": "The handbook of synthetic crafts",
        issued: { literal: "2012" },
        page: "33-58",
      },
    ),
    correct,
  );
});

await test("the containing work is no part of the title", async () => {
  const chapter =
    "Epsilonsen, F. Invented glass blowing. In: Zetaholm, G. (Hrsg.): Handbook of synthetic crafts. Imaginary Press, 2012, S. 33–58.";
  const reference: StructuredReference = parse(chapter);
  const { result, deviating } = await verify(
    {
      ...reference,
      csl: {
        ...reference.csl,
        title:
          "Invented glass blowing. In: Zetaholm, G. (Hrsg.): Handbook of synthetic crafts",
      },
    },
    {
      crossref: [
        {
          type: "chapter",
          title: "Invented glass blowing",
          author: [{ family: "Epsilonsen", given: "Frida" }],
          "container-title": "Crafts",
          issued: { literal: "2012" },
          page: "33-58",
        },
      ],
    },
  );
  assert.notEqual(result.verdict, "not-verifiable");
  assert.ok(!deviating.includes("title"));
});

await test("a journal agrees without the acronym in front of its name", async () => {
  for (const name of [
    "JIM – Journal of Invented Materials",
    "JIM - Journal of Invented Materials",
    "JoInMa – Journal of Invented Materials",
  ])
    assert.equal(
      await judged(article, { ...articleRecord, "container-title": name }),
      correct,
      name,
    );
  // One word after the dash is no journal name of its own.
  assert.equal(
    await judged(inJournal("Materials"), {
      ...articleRecord,
      "container-title": "Invented – Materials",
    }),
    deviates("container-title"),
  );
});

await test("the number of a paper is no part of its title", async () => {
  const numbered = {
    ...articleRecord,
    title: "146. Synthetic lattice growth under slow cooling",
  };
  assert.equal(await judged(article, numbered), correct);
  // A printed number has to be the record's.
  assert.equal(
    await judged(article.replace("Synthetic", "146. Synthetic"), numbered),
    correct,
  );
  assert.notEqual(
    await judged(article.replace("Synthetic", "147 Synthetic"), numbered),
    correct,
  );
  // "10 rules" counts something: only a chapter number may lack its point.
  assert.equal(
    match(article, {
      ...articleRecord,
      title: "10 Synthetic lattice growth under slow cooling",
    }).details.title,
    "differs",
  );
});

await test("a chapter agrees without the number in front of its title", async () => {
  assert.equal(
    await judged(
      "Epsilonsen, F. (2012). Invented glass blowing. In G. Zetaholm (Ed.), Handbook of synthetic crafts (pp. 33–58). Imaginary Press.",
      {
        type: "chapter",
        title: "3 Invented glass blowing",
        raw: { type: "book-chapter" },
        author: [{ family: "Epsilonsen", given: "Frida" }],
        "container-title": "Handbook of synthetic crafts",
        issued: { literal: "2012" },
        page: "33-58",
      },
    ),
    correct,
  );
});

await test("the series that a book Reference leaves out is no deviation", async () => {
  const record: Found = {
    type: "book",
    raw: { type: "book" },
    title: "The invented history of paper lanterns",
    author: [{ family: "Deltaberg", given: "Emil" }],
    "container-title": "Studies in Imaginary Light",
    issued: { literal: "2015" },
  };
  const text =
    "Deltaberg, E. (2015). The invented history of paper lanterns. Imaginary Press.";
  assert.equal(await judged(text, record), correct);
  // Neither a volume nor a page promises the name of the series.
  for (const more of ["Vol. 2.", "S. 24–31."])
    assert.equal(
      match(`${text} ${more}`, record).details["container-title"],
      "open",
      more,
    );
});

await test("a year that stands before the page is no volume", () => {
  const { details } = match(
    "Alphason, B., Betamann, C.: Synthetic lattice growth under slow cooling, in Proc. SPIE, 2019, p. 201.",
  );
  assert.notEqual(details.volume, "differs");
  // A printed volume still counts.
  assert.equal(
    match(article.replace("14(3)", "2017(3)")).details.volume,
    "differs",
  );
});

await test("a journal that the parser joined to a question is no title", async () => {
  const title = "Does synthetic lattice growth need slow cooling?";
  const reference = parse(article);
  const { deviating } = await verify(
    {
      ...reference,
      originalText: `Alphason B, Betamann C (2019) ${title} J Inv Mater 14:201–219`,
      csl: {
        type: "article-journal",
        title: `${title} J Inv Mater`,
        author: articleRecord.author!,
        issued: { literal: "2019" },
      },
    },
    { crossref: [{ ...articleRecord, title }] },
  );
  assert.deepEqual(deviating, []);
});

await test("a word that only begins like the journal's name is no journal", async () => {
  assert.equal(
    await judged(
      "Alphason, B., & Betamann, C. (2019). Depression and lantern light in men. Journal of Mental Health, 14(3), 201–219.",
      {
        ...articleRecord,
        title: "Depression and lantern light",
        "container-title": "Journal of Mental Health",
      },
    ),
    deviates("title"),
  );
});

await test("only an acronym may be missing before a journal", async () => {
  assert.equal(
    await judged(inJournal("European Journal"), {
      ...articleRecord,
      "container-title": "Chemistry – A European Journal",
    }),
    deviates("container-title"),
  );
});

await test("a containing work that the record of a book lacks is a deviation", async () => {
  const title = "The invented history of paper lanterns";
  for (const text of [
    `Deltaberg, Emil. “${title}.” Handbook of Darkness, edited by Gerd Zetaholm, Imaginary Press, 2015, pp. 24–31.`,
    `Deltaberg, Emil. “${title}.” In Handbook of Darkness, edited by Gerd Zetaholm, 24–31. Berlin: Imaginary Press, 2015.`,
    `E. Deltaberg, “${title},” in Handbook of Darkness, G. Zetaholm, Ed. Berlin: Imaginary Press, 2015, pp. 24–31.`,
  ])
    assert.match(
      await judged(text, {
        type: "book",
        raw: { type: "book" },
        title,
        author: [{ family: "Deltaberg", given: "Emil" }],
        "container-title": "Studies in Imaginary Light",
        issued: { literal: "2015" },
      }),
      /^exists-with-deviations: .*container-title/u,
      text,
    );
  const plainText = `Deltaberg, E. (2015). ${title}.`;
  const container = (text: string, type = "book") =>
    match(text, {
      type: "book",
      raw: { type },
      title,
      author: [{ family: "Deltaberg", given: "Emil" }],
      "container-title": "Studies in Imaginary Light",
      issued: { literal: "2015" },
    }).details["container-title"];
  assert.equal(container(`${plainText} S. 24–31.`), "open");
  assert.equal(container(`${plainText} S. 24–31.`, "book-section"), "differs");
  assert.equal(container(`${plainText} H. 3, S. 24–31.`), "differs");
  assert.equal(container(`${plainText} In Darkness, S. 24–31.`), "differs");
});

await test("another number in front of a title is a deviation", async () => {
  const numbered = (n: number) => ({
    ...articleRecord,
    title: `${n}. Synthetic lattice growth under slow cooling`,
  });
  for (const text of [article, din, nature])
    assert.notEqual(
      await judged(text.replace("Synthetic", "147. Synthetic"), numbered(146)),
      correct,
      text,
    );
  // A printed year in front of the title is not its number.
  assert.equal(
    await judged(article.replace("(2019).", "2019."), numbered(146)),
    correct,
  );
  // "50 years of …" counts something.
  assert.notEqual(
    await judged(
      "Epsilonsen, F. (2012). Years of invented glass blowing. In G. Zetaholm (Ed.), Handbook of synthetic crafts (pp. 33–58). Imaginary Press.",
      {
        type: "chapter",
        title: "50 years of invented glass blowing",
        raw: { type: "book-chapter" },
        author: [{ family: "Epsilonsen", given: "Frida" }],
        "container-title": "Handbook of synthetic crafts",
        issued: { literal: "2012" },
        page: "33-58",
      },
    ),
    correct,
  );
});

await test("a printed number stays a part of a short title", () => {
  const { identified } = match(
    "Gammason, D. (2019). 146. Use of lantern oils. Journal of Invented Materials, 201–219.",
    {
      type: "article-journal",
      title: "146. Use of lantern oils",
      "container-title": "Journal of Invented Materials",
      issued: { literal: "2019" },
      page: "201-219",
    },
  );
  assert.equal(identified, true);
});

await test("a year printed as the number of a title is not the year of the work", async () => {
  assert.equal(
    await judged(
      "B. Alphason and C. Betamann, “2019. The year of the paper lantern,” J. Inv. Mater., vol. 14, no. 3, pp. 201–219, 2017.",
      { ...articleRecord, title: "2019. The year of the paper lantern" },
    ),
    deviates("issued"),
  );
});

await test("a year that is named as the volume is one", () => {
  for (const volume of ["Jg. 2019, H. 3", "Bd. 2019"])
    assert.equal(
      match(
        `Alphason, Berta/Betamann, Carl: Synthetic lattice growth under slow cooling, in: Journal of Invented Materials, ${volume}, S. 201-219.`,
      ).details.volume,
      "differs",
      volume,
    );
});

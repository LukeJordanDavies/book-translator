import test from "node:test";
import assert from "node:assert/strict";

import type {
  GlossaryEntry,
  GlossaryCategory,
} from "../database/glossaryRepository.js";

import {
  selectConsistencyGlossaryEntries,
  getCharacterPlaceGuidance,
} from "../services/characterPlaceConsistencyService.js";

function entry(
  id: number,
  sourceTerm: string,
  translatedTerm: string,
  category: GlossaryCategory = "term",
  notes = ""
): GlossaryEntry {
  return {
    id,
    bookId: 15,
    targetLanguage: "French",
    sourceTerm,
    translatedTerm,
    category,
    notes,
    createdAt: "",
    updatedAt: "",
  };
}

const mira = entry(
  1,
  "Mira",
  "Mira",
  "character",
  "Close friend of Rowan"
);

const rowan = entry(
  2,
  "Captain Rowan",
  "le capitaine Rowan",
  "character"
);

const vale = entry(
  3,
  "The Silver Vale",
  "Le Val Argenté",
  "place"
);

const wardstone = entry(
  4,
  "Wardstone",
  "Pierre de garde",
  "term"
);

test(
  "prioritises characters and places when the glossary is full",
  () => {
    const longTerm = entry(
      5,
      "An Extraordinarily Long Technical Term",
      "Un long terme",
      "term"
    );

    const found = selectConsistencyGlossaryEntries(
      "Captain Rowan crossed The Silver Vale " +
        "while carrying An Extraordinarily Long " +
        "Technical Term.",
      [rowan, vale, longTerm],
      { maxEntries: 2 }
    );

    assert.deepEqual(
      found.map((item) => item.category).sort(),
      ["character", "place"]
    );
  }
);

test(
  "prefers a specific title over its shorter alias",
  () => {
    const short = entry(
      6,
      "Rowan",
      "Rowan",
      "character"
    );

    const found = selectConsistencyGlossaryEntries(
      "Captain Rowan arrived.",
      [short, rowan],
      { maxEntries: 1 }
    );

    assert.equal(
      found[0].sourceTerm,
      "Captain Rowan"
    );
  }
);

test(
  "includes characters mentioned in previous source context",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "She looked away.",
      [mira],
      {
        previousContext:
          "Mira stood beside the window.",
      }
    );

    assert.deepEqual(
      found.map((item) => item.sourceTerm),
      ["Mira"]
    );
  }
);

test(
  "recognises translated names in previous context",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "They crossed the bridge.",
      [vale],
      {
        previousContext:
          "Le Val Argenté était silencieux.",
      }
    );

    assert.deepEqual(
      found.map((item) => item.sourceTerm),
      ["The Silver Vale"]
    );
  }
);

test(
  "never pulls ordinary glossary terms from context alone",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "She stopped.",
      [wardstone],
      {
        previousContext:
          "The Wardstone was missing.",
      }
    );

    assert.deepEqual(found, []);
  }
);

test(
  "keeps direct passage matches ahead of context-only names",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "The Wardstone glowed.",
      [wardstone, mira],
      {
        previousContext:
          "Mira approached the door.",
        maxEntries: 1,
      }
    );

    assert.deepEqual(
      found.map((item) => item.sourceTerm),
      ["Wardstone"]
    );
  }
);

test(
  "limits contextual entities and removes duplicates",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "Nothing happened.",
      [mira, rowan, vale],
      {
        previousContext:
          "Mira and Captain Rowan spoke " +
          "in The Silver Vale.",
        chapterContext:
          "Mira had left.",
        maxEntries: 12,
      }
    );

    assert.equal(found.length, 2);

    assert.equal(
      new Set(
        found.map((item) => item.id)
      ).size,
      2
    );
  }
);

test(
  "matches names around formatting markers",
  () => {
    const found = selectConsistencyGlossaryEntries(
      "The [[OPEN_1]]Silver[[CLOSE_1]] " +
        "Vale was quiet.",
      [vale]
    );

    assert.equal(
      found[0].id,
      vale.id
    );
  }
);

test(
  "does not use context unless explicitly provided",
  () => {
    assert.deepEqual(
      selectConsistencyGlossaryEntries(
        "She was tired.",
        [mira]
      ),
      []
    );
  }
);

test(
  "rejects invalid glossary limits",
  () => {
    assert.throws(
      () =>
        selectConsistencyGlossaryEntries(
          "Mira",
          [mira],
          { maxEntries: 0 }
        ),
      /positive integer/
    );

    assert.throws(
      () =>
        selectConsistencyGlossaryEntries(
          "Mira",
          [mira],
          { maxEntries: 1.2 }
        ),
      /positive integer/
    );
  }
);

test(
  "provides entity guidance without changing glossary entries",
  () => {
    const before = JSON.stringify([
      mira,
      wardstone,
    ]);

    assert.equal(
      getCharacterPlaceGuidance([
        wardstone,
      ]),
      ""
    );

    const guidance =
      getCharacterPlaceGuidance([
        mira,
        wardstone,
      ]);

    assert.match(
      guidance,
      /titles, honorifics/i
    );

    assert.match(
      guidance,
      /Do not insert/i
    );

    assert.equal(
      JSON.stringify([
        mira,
        wardstone,
      ]),
      before
    );
  }
);

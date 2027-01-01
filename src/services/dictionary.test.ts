import { describe, expect, it } from "vitest";
import { parseFreeDictionaryResponse } from "./dictionary";

const APPLE_PAYLOAD = [
  {
    word: "apple",
    phonetic: "/ˈæp.əl/",
    phonetics: [{ text: "/ˈæp.əl/" }, { text: "" }],
    meanings: [
      {
        partOfSpeech: "noun",
        definitions: [
          { definition: "A sweet fruit.", example: "An apple a day." },
          { definition: "The tree that bears it." },
        ],
      },
      {
        partOfSpeech: "verb",
        definitions: [{ definition: "To pick apples." }],
      },
    ],
    sourceUrls: ["https://en.wiktionary.org/wiki/apple"],
  },
];

describe("parseFreeDictionaryResponse", () => {
  it("maps meanings to senses and attaches the phonetic to the first sense", () => {
    const { senses, sourceUrl } = parseFreeDictionaryResponse(APPLE_PAYLOAD);
    expect(sourceUrl).toBe("https://en.wiktionary.org/wiki/apple");
    expect(senses).toEqual([
      {
        partOfSpeech: "noun",
        phonetic: "/ˈæp.əl/",
        definitions: ["A sweet fruit.", "The tree that bears it."],
        definitionsZh: [],
        examples: ["An apple a day."],
      },
      {
        partOfSpeech: "verb",
        phonetic: "",
        definitions: ["To pick apples."],
        definitionsZh: [],
        examples: [],
      },
    ]);
  });

  it("falls back to phonetics[].text when phonetic is missing", () => {
    const payload = [
      {
        word: "test",
        phonetics: [{ text: "" }, { text: "/test/" }],
        meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A trial." }] }],
      },
    ];
    expect(parseFreeDictionaryResponse(payload).senses[0]?.phonetic).toBe("/test/");
  });

  it("drops meanings without definitions", () => {
    const payload = [
      {
        word: "x",
        meanings: [
          { partOfSpeech: "noun", definitions: [] },
          { partOfSpeech: "verb", definitions: [{ definition: "To do." }] },
        ],
      },
    ];
    const { senses } = parseFreeDictionaryResponse(payload);
    expect(senses).toHaveLength(1);
    expect(senses[0]?.partOfSpeech).toBe("verb");
  });

  it("returns no senses for malformed or empty payloads", () => {
    expect(parseFreeDictionaryResponse(null).senses).toEqual([]);
    expect(parseFreeDictionaryResponse(undefined).senses).toEqual([]);
    expect(parseFreeDictionaryResponse({ title: "No Definitions Found" }).senses).toEqual([]);
    expect(parseFreeDictionaryResponse([]).senses).toEqual([]);
  });
});

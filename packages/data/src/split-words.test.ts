import { describe, expect, it } from "vitest";
import { splitWords } from "./resolver.js";

describe("splitWords", () => {
  it("joins an opening mark to the first word, so word timings line up", () => {
    expect(splitWords("\u06DE وَقَالَ ٱلَّذِينَ")).toEqual(["\u06DE وَقَالَ", "ٱلَّذِينَ"]);
  });

  it("keeps a pause mark with the word before it", () => {
    expect(splitWords("نَوْمٌ \u06DA لَهُ")).toEqual(["نَوْمٌ \u06DA", "لَهُ"]);
  });
});

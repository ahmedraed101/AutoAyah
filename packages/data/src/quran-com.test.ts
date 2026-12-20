import { describe, expect, it } from "vitest";
import { closeStampGaps, expandGroupedTafsir } from "./quran-com.js";

const OATH = "أقسم الله تعالى بالملائكة تصف في عبادتها صفوفًا متراصة.";
const LORD = "هو خالق السموات والأرض وما بينهما، ومدبر الشمس في مطالعها ومغاربها.";
const OWN = "سواء منكم من أسر في القول وأعلن.";

/** Al-Muyassar on As-Saffat as the API lists it: the first passage explains 37:1-4, the next starts at 37:5. */
const SAFFAT = { 1: OATH, 5: LORD, 6: OWN };

describe("expandGroupedTafsir", () => {
  it("repeats a passage for every ayah it explains", () => {
    const out = expandGroupedTafsir(SAFFAT, 6);
    expect([out[1], out[2], out[3], out[4]]).toEqual([OATH, OATH, OATH, OATH]);
    expect(out[5]).toBe(LORD);
    expect(out[6]).toBe(OWN);
  });

  it("extends the last passage to the end of the surah", () => {
    const out = expandGroupedTafsir({ 180: "الخاتمة" }, 182);
    expect([out[180], out[181], out[182]]).toEqual(["الخاتمة", "الخاتمة", "الخاتمة"]);
  });

  it("leaves the last passage at its own ayah when the surah length is unknown", () => {
    const out = expandGroupedTafsir({ 180: "الخاتمة" });
    expect(out[181]).toBeUndefined();
  });

  it("follows verse numbers, not the order the entries arrived in", () => {
    const out = expandGroupedTafsir({ 6: OWN, 5: LORD, 1: OATH }, 6);
    expect(out[4]).toBe(OATH);
    expect(out[5]).toBe(LORD);
    expect(out[6]).toBe(OWN);
  });

  it("never overwrites a listed ayah, and keeps empty input empty", () => {
    expect(expandGroupedTafsir({})).toEqual({});
    const out = expandGroupedTafsir({ 1: "أولى", 2: "ثانية" }, 3);
    expect([out[1], out[2], out[3]]).toEqual(["أولى", "ثانية", "ثانية"]);
  });
});

describe("closeStampGaps", () => {
  const stamps = (...spans: [number, number][]) => new Map(spans.map(([timestamp_from, timestamp_to], i) => [i + 83, { timestamp_from, timestamp_to }]));

  it("runs each ayah up to the next one and leaves the last as it is", () => {
    const out = closeStampGaps(stamps([1005200, 1017390], [1017590, 1044070], [1044170, 1050000]));
    expect([...out.values()]).toEqual([...stamps([1005200, 1017590], [1017590, 1044170], [1044170, 1050000]).values()]);
  });

  it("keeps ayat that already meet or overlap", () => {
    const touching = stamps([0, 1000], [1000, 2000], [1900, 3000]);
    expect(closeStampGaps(touching)).toEqual(touching);
  });
});

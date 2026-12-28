import { describe, expect, it } from "vitest";
import type { Timeline } from "@autoayah/core";
import { srtContent } from "./render.js";

const ayah = { text: "ayah one", translation: "ayah translation" } as Timeline["slides"][number]["ayah"];

describe("srtContent", () => {
  it("writes one cue per ayah slide when there are no phrases", () => {
    const timeline = {
      fps: 10,
      slides: [{ startFrame: 0, durationInFrames: 20, ayah }, { startFrame: 20, durationInFrames: 10, ayah: { text: "two" } }],
    } as unknown as Pick<Timeline, "slides" | "fps">;
    expect(srtContent(timeline)).toBe(
      ["1", "00:00:00,000 --> 00:00:02,000", "ayah one\nayah translation", "", "2", "00:00:02,000 --> 00:00:03,000", "two", ""].join("\n"),
    );
  });

  it("writes one cue per phrase with sequential numbers across slides", () => {
    const timeline = {
      fps: 10,
      slides: [
        {
          startFrame: 0,
          durationInFrames: 30,
          ayah,
          phrases: [
            { text: "first", translation: "tr one", startFrame: 0, endFrame: 10 },
            { text: "second", startFrame: 10, endFrame: 30 },
          ],
        },
        {
          startFrame: 30,
          durationInFrames: 10,
          ayah,
          phrases: [{ text: "third", translation: "tr three", startFrame: 0, endFrame: 10 }],
        },
      ],
    } as unknown as Pick<Timeline, "slides" | "fps">;
    expect(srtContent(timeline)).toBe(
      [
        "1",
        "00:00:00,000 --> 00:00:01,000",
        "first\ntr one",
        "",
        "2",
        "00:00:01,000 --> 00:00:03,000",
        "second",
        "",
        "3",
        "00:00:03,000 --> 00:00:04,000",
        "third\ntr three",
        "",
      ].join("\n"),
    );
  });
});

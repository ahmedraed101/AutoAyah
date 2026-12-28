import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type VideoConfig } from "./schemas.js";
import { hashConfig } from "./hash.js";

describe("hashConfig", () => {
  it("keeps the hash of a config without a video background", () => {
    const img = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 2,
      reciter: "Alafasy_128kbps",
      backgrounds: [{ type: "image", fromAyah: 1, toAyah: 2, media: { provider: "pexels", id: "1", url: "https://example.com/a.jpg" } }],
    });
    expect(hashConfig(img)).toBe("aefdd72dc55d7453");
  });

  it("hashes a stored config that has no backgrounds key", () => {
    const stored = { surah: 1, from: 1, to: 2, reciter: "Alafasy_128kbps" } as unknown as VideoConfig;
    expect(() => hashConfig(stored)).not.toThrow();
    expect(hashConfig(stored)).toBe(hashConfig({ ...stored }));
  });

  it("changes a video background config so renders with the hard repeat are not reused", () => {
    const video = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 2,
      reciter: "Alafasy_128kbps",
      backgrounds: [{ type: "video", fromAyah: 1, toAyah: 2, media: { provider: "pexels", id: "1", url: "https://example.com/a.mp4", duration: 5 } }],
    });
    expect(hashConfig(video)).toBe("15b3dc5f80ededa2");
  });

  it("is stable for equal configs", () => {
    const a = VideoConfigSchema.parse({ surah: 1, from: 1, to: 1, reciter: "Alafasy_128kbps" });
    const b = VideoConfigSchema.parse({ surah: 1, from: 1, to: 1, reciter: "Alafasy_128kbps" });
    expect(hashConfig(a)).toBe(hashConfig(b));
  });

  it("changes when ayah range changes", () => {
    const a = VideoConfigSchema.parse({ surah: 1, from: 1, to: 1, reciter: "Alafasy_128kbps" });
    const b = VideoConfigSchema.parse({ surah: 1, from: 1, to: 2, reciter: "Alafasy_128kbps" });
    expect(hashConfig(a)).not.toBe(hashConfig(b));
  });

  it("parses a config without a background change to no backgroundChange key", () => {
    const c = VideoConfigSchema.parse({ surah: 1, from: 1, to: 1, reciter: "Alafasy_128kbps" });
    expect(c).not.toHaveProperty("backgroundChange");
  });

  it("changes when a background gets a play setting, and a config without one keeps no play key", () => {
    const base = { surah: 1, from: 1, to: 2, reciter: "Alafasy_128kbps", backgroundChange: { by: "seconds", seconds: 8 } };
    const bg = { type: "color", fromAyah: 1, toAyah: 2, color: "#000000" };
    const plain = VideoConfigSchema.parse({ ...base, backgrounds: [bg, { ...bg, color: "#ffffff" }] });
    const same = VideoConfigSchema.parse({ ...base, backgrounds: [bg, { ...bg, color: "#ffffff" }] });
    const played = VideoConfigSchema.parse({ ...base, backgrounds: [bg, { ...bg, color: "#ffffff", play: { kind: "end" } }] });
    expect(plain.backgrounds[1]).not.toHaveProperty("play");
    expect(hashConfig(plain)).toBe(hashConfig(same));
    expect(hashConfig(played)).not.toBe(hashConfig(plain));
  });
});

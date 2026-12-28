import { describe, expect, it } from "vitest";
import { presetSettings, withPreset } from "./presets.js";
import { PresetSettingsSchema, ProjectSchema, VideoConfigSchema } from "./schemas.js";

const source = VideoConfigSchema.parse({
  surah: 2,
  from: 1,
  to: 5,
  reciter: "Alafasy_128kbps",
  tafsir: "ar-muyassar",
  timing: { ayahOverrides: { "2:3": { holdSeconds: 4 } } },
  backgrounds: [
    { type: "color", fromAyah: 1, toAyah: 3, color: "#000000" },
    { type: "color", fromAyah: 4, toAyah: 5, color: "#ffffff" },
  ],
});

const target = VideoConfigSchema.parse({
  surah: 18,
  from: 10,
  to: 12,
  reciter: "Husary_128kbps",
  timing: { ayahOverrides: { "18:11": { holdSeconds: 2 } } },
  backgrounds: [{ type: "color", fromAyah: 10, toAyah: 12, color: "#123456" }],
});

describe("presetSettings", () => {
  it("keeps no ayat or range fields", () => {
    const settings = presetSettings(source) as Record<string, unknown>;
    for (const key of ["surah", "from", "toSurah", "to", "range", "pngFrame"]) {
      expect(settings).not.toHaveProperty(key);
    }
  });

  it("drops ayah holds on save", () => {
    expect(presetSettings(source).timing.ayahOverrides).toEqual({});
  });

  it("keeps only the first background segment", () => {
    expect(presetSettings(source).backgrounds).toHaveLength(1);
  });

  it("keeps every background segment when the video changes backgrounds", () => {
    const changing = { ...source, backgroundChange: { by: "seconds" as const, seconds: 8 } };
    expect(presetSettings(changing).backgrounds).toHaveLength(2);
    expect(presetSettings(changing).backgroundChange).toEqual({ by: "seconds", seconds: 8 });
  });

  it("drops phrase edits on save", () => {
    const withPhrases = { ...source, phrases: { "2:1": { words: [2] } } };
    expect(presetSettings(withPhrases)).not.toHaveProperty("phrases");
  });

  it("stores a null reciter when the reciter is not chosen", () => {
    expect(presetSettings(source, false).reciter).toBeNull();
    expect(presetSettings(source).reciter).toBe("Alafasy_128kbps");
  });
});

describe("background play", () => {
  const playing = VideoConfigSchema.parse({
    surah: 2,
    from: 1,
    to: 5,
    reciter: "Alafasy_128kbps",
    backgroundChange: { by: "seconds", seconds: 8 },
    backgrounds: [
      { type: "color", fromAyah: 1, toAyah: 3, color: "#000000", play: { kind: "seconds", seconds: 5 } },
      { type: "color", fromAyah: 4, toAyah: 5, color: "#ffffff", play: { kind: "ayah", from: "2:2", to: "2:3" } },
    ],
  });

  it("keeps play on saved backgrounds", () => {
    expect(presetSettings(playing).backgrounds.map((b) => b.play)).toEqual([
      { kind: "seconds", seconds: 5 },
      { kind: "ayah", from: "2:2", to: "2:3" },
    ]);
  });

  it("keeps play when a preset is applied to another video", () => {
    const applied = withPreset(target, presetSettings(playing));
    expect(applied.backgrounds.map((b) => b.play)).toEqual([
      { kind: "seconds", seconds: 5 },
      { kind: "ayah", from: "2:2", to: "2:3" },
    ]);
  });
});

describe("withPreset", () => {
  const settings = presetSettings(source);

  it("keeps the target's ayat, range and holds", () => {
    const applied = withPreset(target, settings);
    expect(applied.surah).toBe(18);
    expect(applied.from).toBe(10);
    expect(applied.to).toBe(12);
    expect(applied.timing.ayahOverrides).toEqual({ "18:11": { holdSeconds: 2 } });
  });

  it("applies the preset's style and reciter", () => {
    const applied = withPreset(target, settings);
    expect(applied.tafsir).toBe("ar-muyassar");
    expect(applied.reciter).toBe("Alafasy_128kbps");
  });

  it("rebases the background onto the target's ayat", () => {
    const applied = withPreset(target, settings);
    expect(applied.backgrounds).toEqual([{ type: "color", fromAyah: 10, toAyah: 12, color: "#000000" }]);
  });

  it("keeps the target's phrase edits", () => {
    const phrased = { ...target, phrases: { "18:11": { words: [3] } } };
    expect(withPreset(phrased, settings).phrases).toEqual({ "18:11": { words: [3] } });
  });

  it("removes the target's background change when the preset has none", () => {
    const changing = { ...target, backgroundChange: { by: "ayah" as const, seconds: 8 } };
    expect("backgroundChange" in withPreset(changing, settings)).toBe(false);
  });

  it("sets the background change when the preset has one", () => {
    const changing = { ...source, backgroundChange: { by: "ayah" as const, seconds: 8 } };
    expect(withPreset(target, presetSettings(changing)).backgroundChange).toEqual({ by: "ayah", seconds: 8 });
  });

  it("keeps the current reciter when the preset has none", () => {
    const applied = withPreset(target, presetSettings(source, false));
    expect(applied.reciter).toBe("Husary_128kbps");
  });
});

describe("schemas", () => {
  it("still rejects a reversed ayah range", () => {
    expect(VideoConfigSchema.safeParse({ ...target, from: 9, to: 8 }).success).toBe(false);
  });

  it("accepts preset settings without ayat", () => {
    expect(PresetSettingsSchema.safeParse(presetSettings(source)).success).toBe(true);
  });

  it("accepts a project without a title", () => {
    const project = {
      id: "p1",
      name: "2-1-5",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      config: source,
    };
    expect(ProjectSchema.safeParse(project).success).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { Slide, Timeline } from "@autoayah/core";
import { audioClips } from "./remotion/frames";

const S = (n: number, startFrame: number, durationInFrames: number, ayahOver: Partial<Slide["ayah"]> = {}): Slide =>
  ({
    ayah: { number: n, text: `آية ${n}`, audioUrl: "/media/audio/x/037001.mp3", audioSeconds: durationInFrames / 30, ...ayahOver },
    startFrame,
    durationInFrames,
    durationInSeconds: durationInFrames / 30,
    tafsirPages: [],
    backgroundIndex: 0,
  }) as Slide;

const basmala = { audioUrl: "/media/audio/x/001001.mp3", seconds: 4 };

describe("audioClips", () => {
  it("plays the sound-only Basmalah while its ayah is on screen and delays that ayah's clip", () => {
    const timeline = {
      fps: 30,
      // The first slide's 6 s hold = 4 s Basmalah lead + its own 2 s.
      slides: [S(1, 0, 180, { audioSeconds: 2, basmalaLead: basmala }), S(2, 180, 60)],
    } as Timeline;
    const clips = audioClips(timeline);
    expect(clips).toHaveLength(3);
    expect(clips[0]).toMatchObject({ src: basmala.audioUrl, fromFrame: 0, durationInFrames: 120 });
    expect(clips[1]!.fromFrame).toBe(120);
    expect(clips[2]!.fromFrame).toBe(180);
  });

  it("plays a crossing Basmalah at the new surah's slide, leaving the earlier slides alone", () => {
    const timeline = {
      fps: 30,
      slides: [
        S(1, 0, 60),
        S(1, 60, 180, { surah: 38, audioSeconds: 2, basmalaLead: basmala }),
        S(2, 240, 60, { surah: 38 }),
      ],
    } as Timeline;
    const clips = audioClips(timeline);
    expect(clips).toHaveLength(4);
    expect(clips[0]!.fromFrame).toBe(0);
    expect(clips[1]).toMatchObject({ src: basmala.audioUrl, fromFrame: 60, durationInFrames: 120 });
    expect(clips[2]!.fromFrame).toBe(180);
    expect(clips[3]!.fromFrame).toBe(240);
  });

  it("without a lead, clips start at their slides as before", () => {
    const clips = audioClips({ fps: 30, slides: [S(1, 0, 60), S(2, 60, 60)] } as Timeline);
    expect(clips.map((c) => c.fromFrame)).toEqual([0, 60]);
  });

  it("a slide held by the lead ends its run clip at its audio, and the run continues gaplessly", () => {
    const run = { url: "/media/audio/x/run.mp3" };
    const timeline = {
      fps: 30,
      slides: [
        S(1, 0, 180, { run: { ...run, offsetMs: 0 }, audioSeconds: 2, basmalaLead: basmala }),
        S(2, 180, 60, { run: { ...run, offsetMs: 2000 }, audioSeconds: 2 }),
      ],
    } as Timeline;
    const clips = audioClips(timeline);
    expect(clips).toHaveLength(3);
    expect(clips[1]).toMatchObject({ src: "/media/audio/x/run.mp3", fromFrame: 120, durationInFrames: 60, trimBeforeMs: 0 });
    expect(clips[2]).toMatchObject({ src: "/media/audio/x/run.mp3", fromFrame: 180, durationInFrames: 60, trimBeforeMs: 2000 });
  });
});

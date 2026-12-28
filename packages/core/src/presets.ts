import { PresetSettingsSchema, type PresetSettings, type VideoConfig } from "./schemas.js";

/** The reusable part of a video. Holds set on single ayat belong to that video, so they stay behind. */
export function presetSettings(config: VideoConfig, reciterChosen = true): PresetSettings {
  return PresetSettingsSchema.parse({
    ...config,
    reciter: reciterChosen ? config.reciter : null,
    timing: { ...config.timing, ayahOverrides: {} },
    backgrounds: config.backgroundChange ? config.backgrounds : config.backgrounds.slice(0, 1),
  });
}

/** Puts a preset on a video, keeping the video's ayat and their holds. */
export function withPreset(config: VideoConfig, settings: PresetSettings): VideoConfig {
  const { backgroundChange: _previous, ...rest } = config;
  return {
    ...rest,
    ...settings,
    reciter: settings.reciter ?? config.reciter,
    timing: { ...settings.timing, ayahOverrides: config.timing.ayahOverrides },
    backgrounds: settings.backgrounds.map((b) => ({ ...b, fromAyah: config.from, toAyah: config.to })),
  };
}

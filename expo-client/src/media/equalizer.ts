/**
 * Graphic equalizer applied by the native player (Android ExoPlayer sink). Ten octave bands with
 * shelving filters at the ends, presets, and an automatic preamp that keeps boosts from clipping.
 */
export const eqFrequencies = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const eqBandLabels = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;
export const EQ_MAX_DB = 12;

export type EqPresetId =
  | 'flat' | 'bass' | 'treble' | 'vocal' | 'loudness' | 'rock' | 'electronic' | 'hiphop' | 'jazz' | 'acoustic' | 'podcast' | 'custom';

export type EqualizerSettings = {
  enabled: boolean;
  preset: EqPresetId;
  /** dB per band, same order as `eqFrequencies`. */
  gains: number[];
};

export const eqPresets: Record<Exclude<EqPresetId, 'custom'>, { label: string; gains: number[] }> = {
  flat: { label: 'Plano', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { label: 'Graves', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  treble: { label: 'Agudos', gains: [0, 0, 0, 0, 0, 0, 1.5, 3, 4.5, 5.5] },
  vocal: { label: 'Vocal', gains: [-2, -2, -1, 0, 2, 3.5, 3.5, 2, 0, -1] },
  loudness: { label: 'Loudness', gains: [5, 4, 2, 0, -1, -1, 0, 1, 3, 4] },
  rock: { label: 'Rock', gains: [4, 3, 1.5, 0, -1, -0.5, 1, 2.5, 3.5, 4] },
  electronic: { label: 'Eletrônica', gains: [5, 4.5, 2, 0, -1.5, 1, 0, 1.5, 4, 5] },
  hiphop: { label: 'Hip-hop', gains: [5.5, 4.5, 2, 2.5, -1, -1, 1, -0.5, 2, 3] },
  jazz: { label: 'Jazz', gains: [3, 2, 1, 2, -1.5, -1.5, 0, 1, 2, 3] },
  acoustic: { label: 'Acústico', gains: [3, 3, 2.5, 1, 1.5, 1.5, 2.5, 3, 2, 1] },
  podcast: { label: 'Voz / podcast', gains: [-4, -3, -1, 1, 3, 4, 3.5, 2, 0, -2] },
};

export const defaultEqualizer: EqualizerSettings = { enabled: false, preset: 'flat', gains: [...eqPresets.flat.gains] };

export function clampGain(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, value)) * 2) / 2;
}

export function sanitizeEqualizer(raw: unknown): EqualizerSettings {
  if (!raw || typeof raw !== 'object') return { ...defaultEqualizer, gains: [...defaultEqualizer.gains] };
  const value = raw as Partial<EqualizerSettings>;
  const gains = Array.isArray(value.gains) && value.gains.length === eqFrequencies.length
    ? value.gains.map((gain) => clampGain(Number(gain)))
    : [...defaultEqualizer.gains];
  const preset = typeof value.preset === 'string' && (value.preset === 'custom' || value.preset in eqPresets)
    ? value.preset as EqPresetId
    : 'custom';
  return { enabled: value.enabled === true, preset, gains };
}

/** Preset gains, or the stored custom curve. */
export function applyPreset(current: EqualizerSettings, preset: EqPresetId): EqualizerSettings {
  if (preset === 'custom') return { ...current, preset };
  return { ...current, preset, gains: [...eqPresets[preset].gains] };
}

/** Changing one band turns the curve into "custom". */
export function setBandGain(current: EqualizerSettings, index: number, gain: number): EqualizerSettings {
  const gains = current.gains.map((value, i) => (i === index ? clampGain(gain) : value));
  return { ...current, preset: 'custom', gains };
}

export type NativeEqualizer = { enabled: boolean; preampDb: number; bands: number[][] };

/**
 * Native filter list: low shelf at 31 Hz, peaking bands in between, high shelf at 16 kHz.
 * The preamp pulls the whole curve down by its largest boost so peaks never clip.
 */
export function toNativeEqualizer(settings: EqualizerSettings): NativeEqualizer {
  const gains = settings.gains.map(clampGain);
  const maxBoost = Math.max(0, ...gains);
  const last = eqFrequencies.length - 1;
  const bands = eqFrequencies.map((frequency, index) => {
    const type = index === 0 ? 1 : index === last ? 2 : 0;
    const q = type === 0 ? 1.41 : 0.71;
    return [type, frequency, gains[index], q];
  });
  const flat = gains.every((gain) => gain === 0);
  return { enabled: settings.enabled && !flat, preampDb: -maxBoost, bands };
}

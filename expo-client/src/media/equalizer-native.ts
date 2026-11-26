import { requireNativeModule } from 'expo';
import { toNativeEqualizer, type EqualizerSettings } from './equalizer';

type ExpoAudioEqualizer = { setEqualizer?: (enabled: boolean, preampDb: number, bands: number[][]) => void };

let module: ExpoAudioEqualizer | null | undefined;

/** Sends the curve to the native player; the setting is global and applies to the current track at once. */
export function applyEqualizer(settings: EqualizerSettings): void {
  if (module === undefined) {
    try { module = requireNativeModule<ExpoAudioEqualizer>('ExpoAudio'); } catch { module = null; }
  }
  const native = toNativeEqualizer(settings);
  try {
    module?.setEqualizer?.(native.enabled, native.preampDb, native.bands);
  } catch {
    // A build without the patched expo-audio simply plays without EQ.
  }
}

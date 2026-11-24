import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePlaybackSignal } from '../media/provider';
import { spectrumBandCount } from '../media/spectrum';
import { usePalette } from './primitives';

type WaveformMode = 'fixed' | 'animated';
const waveformKey = 'discoteca.waveform';
const WaveformContext = createContext<{mode: WaveformMode; select: (mode: WaveformMode) => void}>({
  mode: 'fixed', select: () => {},
});

export function WaveformProvider({children}: {children: ReactNode}) {
  const [mode, setMode] = useState<WaveformMode>('fixed');
  const changed = useRef(false);
  const save = useRef(Promise.resolve());

  useEffect(() => {
    let current = true;
    void SecureStore.getItemAsync(waveformKey).then(value => {
      if (current && !changed.current && value === 'animated') setMode(value);
    }).catch(() => {});
    return () => { current = false; };
  }, []);

  const value = useMemo(() => ({
    mode,
    select: (next: WaveformMode) => {
      changed.current = true;
      setMode(next);
      save.current = save.current.then(() => SecureStore.setItemAsync(waveformKey, next)).catch(() => {});
    },
  }), [mode]);
  return <WaveformContext.Provider value={value}>{children}</WaveformContext.Provider>;
}

export function WaveformPicker() {
  const palette = usePalette();
  const {mode, select} = useContext(WaveformContext);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Forma de onda" style={styles.choices}>
      {(['fixed', 'animated'] as const).map(option => {
        const selected = mode === option;
        const label = option === 'fixed' ? 'Fixa' : 'Animada';
        return <Pressable key={option} accessibilityRole="radio" accessibilityLabel={label}
          accessibilityState={{checked: selected}} onPress={() => select(option)}
          style={({pressed}) => [styles.choice, {
            backgroundColor: selected ? palette.accentSoft : palette.elevated,
            borderColor: selected ? palette.accent : palette.border, opacity: pressed ? 0.72 : 1,
          }]}>
          <Text style={{color: palette.ink, fontWeight: selected ? '800' : '600'}}>{label}</Text>
        </Pressable>;
      })}
    </View>
  );
}

export function useReducedMotion() {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => mounted && setReduce(value), () => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { mounted = false; subscription.remove(); };
  }, []);
  return reduce;
}

const heights = [
  24, 38, 55, 42, 70, 88, 60, 48, 82, 95, 68, 45, 76, 92, 62, 40,
  58, 85, 100, 72, 50, 64, 90, 78, 52, 36, 66, 86, 94, 60, 44, 74,
  88, 65, 48, 80, 96, 70, 50, 62, 84, 72, 46, 58, 78, 64, 42, 30,
];
const restingBar = 0.10;

export const ProgressWave = memo(function ProgressWave({progress, playing, compact = false, zoom}: {
  progress: number; playing: boolean; compact?: boolean; zoom?: number;
}) {
  const theme = usePalette();
  const {mode} = useContext(WaveformContext);
  const reduceMotion = useReducedMotion();
  const subscribeSignal = usePlaybackSignal();
  const count = mode === 'fixed' ? (compact ? 36 : 64) : (compact ? 20 : spectrumBandCount);
  const showsMotion = mode === 'animated' && !reduceMotion;
  const animate = showsMotion && playing;
  const transforms = useMemo(() => showsMotion
    ? Array.from({length: count}, () => new Animated.Value(restingBar))
    : [], [showsMotion, count]);

  useEffect(() => {
    if (!animate) return;
    let stale: ReturnType<typeof setTimeout> | undefined;
    let lastSignal = Date.now();
    const levels = new Uint8Array(count);
    const reset = () => {
      levels.fill(0);
      transforms.forEach(bar => bar.setValue(restingBar));
    };
    const expire = () => {
      const remaining = 300 - (Date.now() - lastSignal);
      if (remaining > 0) stale = setTimeout(expire, remaining);
      else {
        stale = undefined;
        reset();
      }
    };
    stale = setTimeout(expire, 300);
    const remove = subscribeSignal(bands => {
      lastSignal = Date.now();
      stale ??= setTimeout(expire, 300);
      transforms.forEach((bar, index) => {
        const start = Math.floor(index * bands.length / count);
        const end = Math.floor((index + 1) * bands.length / count);
        let peak = 0;
        for (let band = start; band < end; band++) peak = Math.max(peak, bands[band]);
        const level = Math.round(peak * 63);
        if (levels[index] !== level) {
          levels[index] = level;
          bar.setValue(restingBar + (level / 63) * (1 - restingBar));
        }
      });
    });
    return () => {
      remove();
      clearTimeout(stale);
      reset();
    };
  }, [animate, count, subscribeSignal, transforms]);

  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.wave, compact ? styles.miniWave : styles.seekWave, mode === 'animated' && styles.animatedWave]}>
      {Array.from({length: count}, (_, index) => {
        const center = (index + 0.5) / count;
        const grow = mode === 'fixed' && zoom !== undefined && !reduceMotion
          ? 1 + 0.38 * Math.max(0, 1 - Math.abs(center - zoom) * 7) : 1;
        const bar = {
          height: showsMotion ? (compact ? 7 : 24) : Math.max(2, Math.min(compact ? 7 : 24,
            heights[index % heights.length] * (compact ? 0.065 : 0.22) * grow)),
          backgroundColor: (showsMotion || center <= progress) && center > (showsMotion ? 0.55 : 0.34)
            ? theme.coral : theme.accent,
          opacity: showsMotion || center <= progress ? 1 : 0.29,
        };
        return showsMotion
          ? <Animated.View key={index} style={[styles.bar, bar, {transform: [{scaleY: transforms[index]}]}]} />
          : <View key={index} style={[styles.bar, bar]} />;
      })}
    </View>
  );
});

export function LiveWave({playing, compact = false}: {playing: boolean; compact?: boolean}) {
  const {mode} = useContext(WaveformContext);
  if (mode !== 'animated') return null;
  const wave = <ProgressWave progress={1} playing={playing} compact={compact} />;
  return compact ? wave : <View style={styles.liveWave}>{wave}</View>;
}

const styles = StyleSheet.create({
  choices: {flexDirection: 'row', gap: 8},
  choice: {flex: 1, minHeight: 44, paddingHorizontal: 9, borderRadius: 11, borderWidth: 1,
    justifyContent: 'center', alignItems: 'center'},
  wave: {position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 2},
  animatedWave: {gap: 3},
  miniWave: {height: 7, bottom: 2, left: 14, right: 14},
  seekWave: {height: 25, left: 10, right: 10},
  liveWave: {height: 25},
  bar: {minWidth: 0, flex: 1, borderRadius: 2},
});

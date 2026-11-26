import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDiscoteca } from '../data';
import {
  EQ_MAX_DB,
  applyPreset,
  clampGain,
  eqBandLabels,
  eqPresets,
  setBandGain,
  type EqPresetId,
  type EqualizerSettings,
} from '../media/equalizer';
import { applyEqualizer } from '../media/equalizer-native';
import { alpha } from './ambient';
import type { ArtworkPalette } from './artwork-palette';
import { GlassSurface } from './glass';
import { hapticSelection } from './haptics';
import { IconButton, common, usePalette } from './primitives';

const TRACK_HEIGHT = 168;
const presetOrder = Object.keys(eqPresets) as Exclude<EqPresetId, 'custom'>[];

/**
 * Ten-band equalizer. Dragging a band is heard live (native call on every move) and saved when
 * the finger lifts, so persistence does not run on every frame.
 */
export function EqualizerSheet({ palette, onClose }: { palette: ArtworkPalette; onClose: () => void }) {
  const theme = usePalette();
  const { preferences, updatePreferences } = useDiscoteca();
  const [draft, setDraft] = useState<EqualizerSettings>(preferences.equalizer);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  const commit = (next: EqualizerSettings) => {
    setDraft(next);
    applyEqualizer(next);
    updatePreferences({ equalizer: next });
  };
  const preview = (next: EqualizerSettings) => {
    setDraft(next);
    applyEqualizer(next);
  };

  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar equalizador" style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={onClose} />
      <View style={styles.host} pointerEvents="box-none">
        <GlassSurface style={styles.sheet} borderColor={palette.border} opaqueColor={theme.surface} tintColor={alpha(theme.surface, 0.97)}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.header}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Equalizador</Text>
                <Text style={{ color: theme.muted, fontSize: 13 }}>
                  {draft.enabled ? (draft.preset === 'custom' ? 'Personalizado' : eqPresets[draft.preset].label) : 'Desligado'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Ligar equalizador"
                value={draft.enabled}
                onValueChange={(enabled) => { hapticSelection(); commit({ ...draftRef.current, enabled }); }}
                trackColor={{ true: alpha(palette.accent, 0.55), false: theme.border }}
                thumbColor={draft.enabled ? palette.accent : theme.muted}
              />
              <IconButton name="close" label="Fechar" onPress={onClose} />
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presets}>
              {presetOrder.map((id) => {
                const selected = draft.preset === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={eqPresets[id].label}
                    onPress={() => { hapticSelection(); commit({ ...applyPreset(draftRef.current, id), enabled: true }); }}
                    style={({ pressed }) => [styles.preset, {
                      backgroundColor: selected ? alpha(palette.accent, 0.2) : alpha(theme.ink, 0.06),
                      borderColor: selected ? alpha(palette.accent, 0.5) : alpha(theme.ink, 0.12),
                      opacity: pressed ? 0.7 : 1,
                    }]}
                  >
                    <Text style={{ color: selected ? palette.accent : theme.ink, fontWeight: selected ? '800' : '600', fontSize: 13 }}>
                      {eqPresets[id].label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={[styles.bands, { opacity: draft.enabled ? 1 : 0.45 }]}>
              {draft.gains.map((gain, index) => (
                <EqBand
                  key={eqBandLabels[index]}
                  label={eqBandLabels[index]}
                  gain={gain}
                  palette={palette}
                  onChange={(value) => preview({ ...setBandGain(draftRef.current, index, value), enabled: true })}
                  onCommit={() => commit(draftRef.current)}
                />
              ))}
            </View>
            <Text style={[styles.note, { color: theme.muted }]}>
              Vale para tudo que o Vitrola toca, em qualquer fone. O volume é reduzido automaticamente quando há reforço, para não distorcer.
            </Text>
          </SafeAreaView>
        </GlassSurface>
      </View>
    </View>
  );
}

function EqBand({ label, gain, palette, onChange, onCommit }: {
  label: string;
  gain: number;
  palette: ArtworkPalette;
  onChange: (gain: number) => void;
  onCommit: () => void;
}) {
  const theme = usePalette();
  const handlers = useRef({ onChange, onCommit });
  handlers.current = { onChange, onCommit };
  const startGain = useRef(gain);
  const gainRef = useRef(gain);
  gainRef.current = gain;

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { startGain.current = gainRef.current; },
    onPanResponderMove: (_, g) => {
      const next = clampGain(startGain.current - (g.dy / (TRACK_HEIGHT / 2)) * EQ_MAX_DB);
      if (next !== gainRef.current) {
        if (next === 0) hapticSelection();
        handlers.current.onChange(next);
      }
    },
    onPanResponderRelease: () => handlers.current.onCommit(),
    onPanResponderTerminate: () => handlers.current.onCommit(),
  }), []);

  const half = TRACK_HEIGHT / 2;
  const offset = (gain / EQ_MAX_DB) * half;
  return (
    <View style={styles.band}>
      <Text style={[styles.gain, { color: gain === 0 ? theme.muted : palette.accent }]}>
        {gain > 0 ? `+${gain}` : gain}
      </Text>
      <View
        {...pan.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`${label} hertz`}
        accessibilityValue={{ text: `${gain} dB` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          const next = clampGain(gain + (event.nativeEvent.actionName === 'increment' ? 1 : -1));
          handlers.current.onChange(next);
          handlers.current.onCommit();
        }}
        style={styles.touch}
      >
        <View style={[styles.track, { backgroundColor: alpha(theme.ink, 0.1) }]}>
          <View style={[styles.zero, { backgroundColor: alpha(theme.ink, 0.25) }]} />
          <View style={[styles.fill, {
            backgroundColor: palette.accent,
            top: offset >= 0 ? half - offset : half,
            height: Math.abs(offset),
          }]} />
        </View>
        <View style={[styles.thumb, {
          top: half - offset - 11,
          backgroundColor: palette.accent,
          boxShadow: `0 0 12px ${alpha(palette.accent, 0.6)}`,
        }]} />
      </View>
      <Text style={[styles.label, { color: theme.muted }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 },
  presets: { gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  preset: { minHeight: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  bands: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 12 },
  band: { flex: 1, alignItems: 'center', gap: 6 },
  gain: { fontSize: 11, fontWeight: '800', fontVariant: ['tabular-nums'] },
  touch: { width: 34, height: TRACK_HEIGHT, alignItems: 'center' },
  track: { width: 6, height: TRACK_HEIGHT, borderRadius: 3, overflow: 'hidden' },
  zero: { position: 'absolute', left: 0, right: 0, top: TRACK_HEIGHT / 2 - 0.5, height: 1 },
  fill: { position: 'absolute', left: 0, right: 0 },
  thumb: { position: 'absolute', width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#ffffffcc' },
  label: { fontSize: 11, fontWeight: '700' },
  note: { fontSize: 12, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18 },
});

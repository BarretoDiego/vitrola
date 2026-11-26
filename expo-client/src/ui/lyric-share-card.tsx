import { useEffect, useMemo, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { BackHandler, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LyricLine, MediaTrack } from '../media';
import type { ArtworkPalette } from './artwork-palette';
import { hapticLight, hapticSelection, hapticSuccess, hapticWarning } from './haptics';
import { Artwork, Icon, IconButton, common, usePalette } from './primitives';

type CardThemeId = 'artwork' | 'midnight' | 'paper';

const MAX_SELECTED_LINES = 5;

export function LyricShareCardModal({
  visible,
  track,
  lines,
  translatedLines,
  initialIndex = 0,
  palette,
  onClose,
}: {
  visible: boolean;
  track: MediaTrack;
  lines: readonly LyricLine[];
  translatedLines?: readonly string[] | null;
  initialIndex?: number;
  palette: ArtworkPalette;
  onClose: () => void;
}) {
  const theme = usePalette();
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [cardTheme, setCardTheme] = useState<CardThemeId>('artwork');

  useEffect(() => {
    if (!visible) return;
    const start = Math.max(0, Math.min(lines.length - 1, initialIndex >= 0 ? initialIndex : 0));
    const defaults: number[] = [];
    for (let i = start; i < Math.min(lines.length, start + 2); i++) {
      defaults.push(i);
    }
    setSelectedIndices(defaults);
  }, [initialIndex, lines.length, visible]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose, visible]);

  const cardColors = useMemo(() => {
    if (cardTheme === 'midnight') {
      return {
        gradient: ['#141526', '#211E3A', '#11121F'] as const,
        ink: '#F6F3FF',
        muted: '#BDB7DA',
        accent: palette.accent,
        border: 'rgba(255,255,255,0.14)',
        badgeBg: 'rgba(255,255,255,0.08)',
      };
    }
    if (cardTheme === 'paper') {
      return {
        gradient: ['#F7F4FC', '#EFE9F9', '#E6DEF5'] as const,
        ink: '#1B1A39',
        muted: '#555270',
        accent: '#6447A7',
        border: 'rgba(27,26,57,0.12)',
        badgeBg: 'rgba(100,71,167,0.1)',
      };
    }
    return {
      gradient: palette.hero,
      ink: palette.ink,
      muted: palette.muted,
      accent: palette.accent,
      border: palette.border,
      badgeBg: palette.accentSoft,
    };
  }, [cardTheme, palette]);

  if (!visible) return null;

  const toggleLine = (idx: number) => {
    setSelectedIndices((current) => {
      if (current.includes(idx)) {
        if (current.length === 1) {
          hapticWarning();
          return current;
        }
        hapticSelection();
        return current.filter((item) => item !== idx);
      }
      if (current.length >= MAX_SELECTED_LINES) {
        hapticWarning();
        return current;
      }
      hapticSelection();
      return [...current, idx].sort((a, b) => a - b);
    });
  };

  const selectedVerses = selectedIndices
    .map((idx) => ({
      idx,
      text: lines[idx]?.text ?? '',
      translation: translatedLines?.[idx]?.trim() || '',
    }))
    .filter((item) => item.text.length > 0);

  const handleShare = async () => {
    if (!selectedVerses.length) return;
    hapticSuccess();
    const quote = selectedVerses
      .map((item) => (item.translation ? `${item.text}\n(${item.translation})` : item.text))
      .join('\n');
    const attribution = [track.title, track.artist].filter(Boolean).join(' — ');
    const message = `“${quote}”\n\n${attribution}\nvia Vitrola`;
    try {
      await Share.share({
        title: attribution,
        message,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]} accessibilityViewIsModal>
      <View style={styles.header}>
        <IconButton name="close" label="Fechar compartilhamento" onPress={() => { hapticLight(); onClose(); }} />
        <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flex: 1, textAlign: 'center' }]}>
          Compartilhar trecho
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Styled Lyric Card Preview */}
        <LinearGradient
          colors={cardColors.gradient}
          locations={[0, 0.55, 1]}
          style={[styles.card, { borderColor: cardColors.border }]}
        >
          <View style={styles.cardTop}>
            <Artwork size={48} uri={track.artworkUri} headers={track.artworkHeaders} seed={track.title} />
            <View style={styles.shrink}>
              <Text numberOfLines={1} style={{ color: cardColors.ink, fontWeight: '800', fontSize: 16 }}>
                {track.title}
              </Text>
              {track.artist ? (
                <Text numberOfLines={1} style={{ color: cardColors.muted, fontSize: 13, fontWeight: '600' }}>
                  {track.artist}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.cardVerses}>
            {selectedVerses.map((item) => (
              <View key={item.idx} style={{ gap: 2 }}>
                <Text style={{ color: cardColors.ink, fontSize: 20, lineHeight: 28, fontWeight: '800', letterSpacing: -0.3 }}>
                  {item.text}
                </Text>
                {item.translation ? (
                  <Text style={{ color: cardColors.muted, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>
                    {item.translation}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>

          <View style={styles.cardFooter}>
            <View style={[styles.brandPill, { backgroundColor: cardColors.badgeBg }]}>
              <Icon name="vinyl" size={13} color={cardColors.accent} />
              <Text style={{ color: cardColors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 0.4 }}>
                VITROLA
              </Text>
            </View>
          </View>
        </LinearGradient>

        {/* 3 color variation swatches */}
        <View style={styles.themeRow}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: '700' }}>Estilo do card</Text>
          <View style={styles.swatches}>
            {(
              [
                { id: 'artwork', label: 'Capa', swatch: palette.hero[0], ring: palette.accent },
                { id: 'midnight', label: 'Noturno', swatch: '#19192D', ring: '#C3ABFF' },
                { id: 'paper', label: 'Claro', swatch: '#F2ECF9', ring: '#6447A7' },
              ] as const
            ).map((opt) => {
              const selected = cardTheme === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="radio"
                  accessibilityLabel={`Tema ${opt.label}`}
                  accessibilityState={{ checked: selected }}
                  onPress={() => { hapticSelection(); setCardTheme(opt.id); }}
                  style={({ pressed }) => [
                    styles.swatchBtn,
                    {
                      borderColor: selected ? theme.accent : theme.border,
                      backgroundColor: selected ? theme.accentSoft : theme.surface,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <View style={[styles.swatchDot, { backgroundColor: opt.swatch, borderColor: opt.ring }]} />
                  <Text style={{ color: theme.ink, fontSize: 12, fontWeight: selected ? '800' : '600' }}>{opt.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Verse selector (1-5 lines) */}
        <View style={{ gap: 6 }}>
          <View style={styles.selectorHeader}>
            <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 15 }}>Escolha de 1 a 5 versos</Text>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '700' }}>
              {selectedIndices.length}/{MAX_SELECTED_LINES}
            </Text>
          </View>
          {lines.map((line, idx) => {
            const active = selectedIndices.includes(idx);
            return (
              <Pressable
                key={idx}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                onPress={() => toggleLine(idx)}
                style={({ pressed }) => [
                  styles.lineOption,
                  {
                    backgroundColor: active ? theme.accentSoft : theme.surface,
                    borderColor: active ? theme.accent : theme.border,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Icon name={active ? 'check' : 'lyrics'} size={16} color={active ? theme.accent : theme.muted} />
                <Text style={{ color: theme.ink, fontSize: 14, fontWeight: active ? '700' : '500', flex: 1 }}>
                  {line.text}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      <View style={[styles.footer, { borderColor: theme.border, backgroundColor: theme.background }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Compartilhar trecho selecionado"
          disabled={selectedVerses.length === 0}
          onPress={() => void handleShare()}
          style={({ pressed }) => [
            styles.shareBtn,
            {
              backgroundColor: theme.accent,
              opacity: selectedVerses.length === 0 ? 0.45 : pressed ? 0.78 : 1,
            },
          ]}
        >
          <Icon name="share" size={18} color={theme.accentInk} />
          <Text style={{ color: theme.accentInk, fontSize: 16, fontWeight: '800' }}>Compartilhar</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, minHeight: 54 },
  content: { padding: 16, paddingBottom: 32, gap: 16, maxWidth: 620, width: '100%', alignSelf: 'center' },
  shrink: { flex: 1, minWidth: 0, gap: 2 },
  card: {
    borderRadius: 24,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: 18,
    boxShadow: '0 14px 32px rgba(0,0,0,0.28)',
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardVerses: { gap: 8, paddingVertical: 4 },
  cardFooter: { flexDirection: 'row', justifyContent: 'flex-end' },
  brandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  themeRow: { gap: 8 },
  swatches: { flexDirection: 'row', gap: 8 },
  swatchBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  swatchDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  selectorHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  lineOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footer: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  shareBtn: {
    minHeight: 52,
    borderRadius: 18,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    maxWidth: 620,
    width: '100%',
    alignSelf: 'center',
  },
});

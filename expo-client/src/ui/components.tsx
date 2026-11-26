import { memo, useEffect, useRef, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Album, Artist } from '../../opensubsonic';
import { useDiscoteca } from '../data';
import { useCoverUri } from '../data/catalog';
import { coverSizes } from '../data/library';
import {
  toggleTrackSort, trackSortLabels, type TrackSort, type TrackSortField,
} from '../data/track-sorting';
import type { MediaDownload, MediaTrack } from '../media';
import { alpha, useAmbientPalette } from './ambient';
import { hapticSelection } from './haptics';
import { Action, Artwork, Icon, IconButton, common, formatTime, usePalette, type IconName } from './primitives';
import { useReducedMotion } from './waveform';

export const pagePadding = 16;
export const railWidth = 166;
export const minTarget = 44;

export function useWide() {
  const { width, height } = useWindowDimensions();
  return width >= 780 && width > height;
}

/** Columns/card width for cover grids, accounting for the side rail and safe areas. */
export function useGrid(gap = 12) {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const wide = useWide();
  const content = Math.min(1100, width - (wide ? railWidth : 0) - left - right) - pagePadding * 2;
  const columns = Math.max(2, Math.min(6, Math.floor((content + gap) / (150 + gap))));
  return { columns, gap, width: Math.floor((content - (columns - 1) * gap) / columns), content };
}

const requestSize = (size: number) => size <= 64 ? 150 : size <= 170 ? coverSizes.thumb : 600;

/** Server cover at the right resolution for the space it fills; falls back to a tinted placeholder. */
export const Cover = memo(function Cover({ id, size, seed, icon = 'music', round }: {
  id?: string; size: number; seed: string; icon?: IconName; round?: boolean;
}) {
  const cover = useCoverUri();
  const request = requestSize(size);
  return <Artwork size={size} uri={cover(id, request)} placeholderUri={request > coverSizes.thumb ? cover(id, coverSizes.thumb) : undefined}
    seed={seed} icon={icon} round={round} />;
});

/** Cover for a track: local file when downloaded, otherwise a small server cover. */
export const TrackCover = memo(function TrackCover({ track, size }: { track: MediaTrack; size: number }) {
  const icon: IconName = track.kind === 'radio' ? 'radio' : track.kind === 'podcast' ? 'podcast' : 'music';
  if (track.artworkUri && !/^https?:/i.test(track.artworkUri)) {
    return <Artwork size={size} uri={track.artworkUri} seed={track.title} icon={icon} />;
  }
  if (track.coverArt) return <Cover id={track.coverArt} size={size} seed={track.title} icon={icon} />;
  return <Artwork size={size} uri={track.artworkUri} headers={track.artworkHeaders} seed={track.title} icon={icon} />;
});

export function Header({ title, onBack, right, large }: { title?: string; onBack?: () => void; right?: ReactNode; large?: boolean }) {
  const theme = usePalette();
  return (
    <View style={styles.header}>
      {onBack ? <IconButton name="back" label="Voltar" onPress={onBack} /> : null}
      <Text accessibilityRole="header" numberOfLines={1}
        style={[large ? common.title : styles.headerTitle, { color: theme.ink, flex: 1 }]}>{title}</Text>
      {right}
    </View>
  );
}

export function SectionTitle({ title, onPress, hint }: { title: string; onPress?: () => void; hint?: string }) {
  const theme = usePalette();
  const content = (
    <>
      <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flexShrink: 1 }]}>{title}</Text>
      {onPress ? <Icon name="more" size={16} color={theme.muted} /> : null}
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ver tudo`} accessibilityHint={hint} onPress={onPress}
      style={({ pressed }) => [styles.sectionTitle, { opacity: pressed ? 0.6 : 1 }]}>{content}</Pressable>
  ) : <View style={styles.sectionTitle}>{content}</View>;
}

export const AlbumCard = memo(function AlbumCard({ album, width, onPress, onLongPress }: {
  album: Album; width: number; onPress: (album: Album) => void; onLongPress?: (album: Album) => void;
}) {
  const theme = usePalette();
  const meta = [album.artist, album.year].filter(Boolean).join(' · ');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${album.name}${meta ? `, ${meta}` : ''}`}
      accessibilityHint="Abre o álbum. Toque longo para mais opções"
      accessibilityActions={onLongPress ? [{ name: 'more', label: 'Mais opções' }] : undefined}
      onAccessibilityAction={() => onLongPress?.(album)}
      onPress={() => onPress(album)} onLongPress={onLongPress ? () => onLongPress(album) : undefined} delayLongPress={320}
      style={({ pressed }) => [{ width, gap: 6, opacity: pressed ? 0.7 : 1 }]}>
      <Cover id={album.coverArt} size={width} seed={album.name} icon="album" />
      <View style={{ gap: 1 }}>
        <Text numberOfLines={2} style={{ color: theme.ink, fontWeight: '700', fontSize: 14, lineHeight: 18 }}>{album.name}</Text>
        {meta ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{meta}</Text> : null}
      </View>
    </Pressable>
  );
});

export const ArtistRow = memo(function ArtistRow({ artist, onPress, onLongPress }: {
  artist: Artist; onPress: (artist: Artist) => void; onLongPress?: (artist: Artist) => void;
}) {
  const theme = usePalette();
  const count = artist.albumCount ? `${artist.albumCount} ${artist.albumCount === 1 ? 'álbum' : 'álbuns'}` : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${artist.name}${count ? `, ${count}` : ''}`}
      accessibilityHint={onLongPress ? 'Abre o artista. Toque longo para mais opções' : undefined}
      accessibilityActions={onLongPress ? [{ name: 'more', label: 'Mais opções' }] : undefined}
      onAccessibilityAction={() => onLongPress?.(artist)}
      onPress={() => onPress(artist)}
      onLongPress={onLongPress ? () => onLongPress(artist) : undefined}
      delayLongPress={320}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
    >
      <Cover id={artist.coverArt} size={52} seed={artist.name} icon="artist" round />
      <View style={styles.grow}>
        <Text numberOfLines={1} style={{ color: theme.ink, fontWeight: '700', fontSize: 16 }}>{artist.name}</Text>
        {count ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{count}</Text> : null}
      </View>
      <Icon name="more" size={14} color={theme.muted} />
    </Pressable>
  );
});

export const rowHeight = 60;

type TrackRowProps = {
  track: MediaTrack;
  /** Shows a track number (album pages) instead of a cover. */
  number?: number;
  subtitle?: string;
  current?: boolean;
  starred?: boolean;
  download?: MediaDownload;
  /** Dimmed and not playable (e.g. radio without stream). */
  disabled?: boolean;
  onPress: (track: MediaTrack) => void;
  onMore?: (track: MediaTrack) => void;
};

export const TrackRow = memo(function TrackRow({
  track, number, subtitle, current, starred: starredProp, download, disabled, onPress, onMore,
}: TrackRowProps) {
  const theme = usePalette();
  const { isStarred } = useDiscoteca();
  const isSong = track.kind === undefined || track.kind === 'song';
  const starred = isSong && (starredProp ?? isStarred(track));
  const ready = download?.status === 'ready';
  const busy = download?.status === 'queued' || download?.status === 'downloading';
  const sub = subtitle ?? [track.artist, track.album && track.album !== track.artist ? track.album : undefined].filter(Boolean).join(' · ');
  const label = [
    track.title,
    sub,
    starred ? 'curtida' : undefined,
    track.duration ? formatTime(track.duration) : undefined,
    ready ? 'disponível offline' : busy ? 'baixando' : undefined,
    current ? 'tocando agora' : undefined,
  ].filter(Boolean).join(', ');
  return (
    <View style={styles.trackRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
        accessibilityHint="Toca esta faixa. Toque longo para mais opções"
        accessibilityActions={onMore ? [{ name: 'more', label: 'Mais opções' }] : undefined}
        onAccessibilityAction={() => onMore?.(track)}
        onPress={() => onPress(track)} onLongPress={onMore ? () => onMore(track) : undefined} delayLongPress={320}
        style={({ pressed }) => [styles.trackMain, { opacity: disabled ? 0.45 : pressed ? 0.65 : 1 }]}>
        {number !== undefined ? (
          <View style={styles.numberSlot}>
            {current ? <Icon name="sound" size={16} color={theme.accent} />
              : <Text style={{ color: theme.muted, fontSize: 14, fontVariant: ['tabular-nums'] }}>{number}</Text>}
          </View>
        ) : <TrackCover track={track} size={46} />}
        <View style={styles.grow}>
          <Text numberOfLines={1} style={{ color: current ? theme.accent : theme.ink, fontWeight: '600', fontSize: 15 }}>{track.title}</Text>
          {sub ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{sub}</Text> : null}
        </View>
        {starred ? <Icon name="heartFill" size={14} color={theme.coral} /> : null}
        {busy ? <ActivityIndicator size="small" color={theme.accent} accessibilityLabel="Baixando" /> : null}
        {ready ? <Icon name="downloaded" size={16} color={theme.accent} /> : null}
        {number === undefined && current ? <Icon name="sound" size={16} color={theme.accent} /> : null}
        {number !== undefined && track.duration ? (
          <Text style={{ color: theme.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>{formatTime(track.duration)}</Text>
        ) : null}
      </Pressable>
      {onMore ? <IconButton name="dots" label={`Mais opções para ${track.title}`} onPress={() => onMore(track)} /> : null}
    </View>
  );
});

const defaultSortFields: readonly TrackSortField[] = ['default', 'title', 'artist', 'album', 'duration', 'starred'];

export function TrackSortBar({
  sort,
  onChange,
  fields = defaultSortFields,
  statusNote,
}: {
  sort: TrackSort;
  onChange: (next: TrackSort) => void;
  fields?: readonly TrackSortField[];
  statusNote?: string;
}) {
  const theme = usePalette();
  return (
    <View style={styles.sortBarWrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="radiogroup"
        accessibilityLabel="Ordenar músicas"
        contentContainerStyle={styles.sortBar}
      >
        <View style={styles.sortIconLead}>
          <Icon name="sort" size={15} color={theme.muted} />
        </View>
        {fields.map((field) => {
          const selected = sort.field === field;
          const showDirection = selected && field !== 'default';
          return (
            <Pressable
              key={field}
              accessibilityRole="radio"
              accessibilityLabel={`${trackSortLabels[field]}${showDirection ? (sort.direction === 'asc' ? ', crescente' : ', decrescente') : ''}`}
              accessibilityState={{ checked: selected }}
              onPress={() => {
                hapticSelection();
                onChange(toggleTrackSort(sort, field));
              }}
              style={({ pressed }) => [
                styles.sortPill,
                {
                  backgroundColor: selected ? theme.accentSoft : theme.surface,
                  borderColor: selected ? theme.accent : theme.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Text style={{ color: selected ? theme.accent : theme.muted, fontWeight: selected ? '800' : '600', fontSize: 13 }}>
                {trackSortLabels[field]}
              </Text>
              {showDirection ? (
                <Icon name={sort.direction === 'asc' ? 'up' : 'down'} size={12} color={theme.accent} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {statusNote ? (
        <Text style={[styles.sortNote, { color: theme.muted }]} accessibilityLiveRegion="polite">{statusNote}</Text>
      ) : null}
    </View>
  );
}

export function SearchField({ query, setQuery, placeholder, autoFocus }: {
  query: string; setQuery: (query: string) => void; placeholder?: string; autoFocus?: boolean;
}) {
  const theme = usePalette();
  return (
    <View style={[styles.search, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Icon name="search" color={theme.muted} size={18} />
      <TextInput autoCorrect={false} autoCapitalize="none" autoFocus={autoFocus} placeholder={placeholder ?? 'Artistas, álbuns e músicas'}
        accessibilityLabel={placeholder ?? 'Buscar na biblioteca'} placeholderTextColor={theme.muted} returnKeyType="search"
        value={query} onChangeText={setQuery} style={{ flex: 1, minWidth: 0, fontSize: 16, color: theme.ink, paddingVertical: 10, minHeight: minTarget }} />
      {query ? <IconButton name="close" label="Limpar busca" onPress={() => setQuery('')} /> : null}
    </View>
  );
}

/** Filters tracks locally by title, artist or album (accent-insensitive). */
export function filterTracksLocally(tracks: readonly MediaTrack[], query: string): MediaTrack[] {
  const needle = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!needle) return [...tracks];
  return tracks.filter((track) => {
    const haystack = [track.title, track.artist, track.album, track.genre]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return haystack.includes(needle);
  });
}

/** Collapsible local quick-filter bar for Songs, Downloads, and Playlists. */
export function QuickFilterBar({
  query,
  onChange,
  open,
  onToggle,
  placeholder = 'Filtrar nesta lista…',
  count,
  total,
}: {
  query: string;
  onChange: (value: string) => void;
  open: boolean;
  onToggle: () => void;
  placeholder?: string;
  count?: number;
  total?: number;
}) {
  const theme = usePalette();
  if (!open) {
    return (
      <View style={styles.filterCollapsed}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir filtro rápido"
          onPress={() => { hapticSelection(); onToggle(); }}
          style={({ pressed }) => [
            styles.filterChip,
            { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Icon name="filter" size={15} color={theme.accent} />
          <Text style={{ color: theme.ink, fontSize: 13, fontWeight: '700' }}>Filtrar</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.filterExpanded}>
      <View style={[styles.search, { backgroundColor: theme.surface, borderColor: theme.accent, minHeight: 44 }]}>
        <Icon name="filter" color={theme.accent} size={17} />
        <TextInput
          autoCorrect={false}
          autoCapitalize="none"
          autoFocus
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          placeholderTextColor={theme.muted}
          returnKeyType="done"
          value={query}
          onChangeText={onChange}
          style={{ flex: 1, minWidth: 0, fontSize: 15, color: theme.ink, paddingVertical: 8, minHeight: 40 }}
        />
        <IconButton
          name="close"
          label="Fechar filtro rápido"
          size={38}
          onPress={() => {
            onChange('');
            onToggle();
          }}
        />
      </View>
      {query.trim() && count !== undefined && total !== undefined ? (
        <Text style={{ color: theme.muted, fontSize: 12 }}>
          {count} de {total} {total === 1 ? 'faixa' : 'faixas'}
        </Text>
      ) : null}
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const theme = usePalette();
  const palette = useAmbientPalette();
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: active }}
      onPress={() => { if (!active) hapticSelection(); onPress(); }}
      style={({ pressed }) => [styles.chip, active ? {
        backgroundColor: alpha(palette.accent, 0.2), borderColor: alpha(palette.accent, 0.45),
        boxShadow: `0 0 16px ${alpha(palette.accent, 0.22)}`,
      } : {
        backgroundColor: alpha(theme.ink, 0.06), borderColor: alpha(theme.ink, 0.12),
      }, { opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: active ? palette.accent : theme.ink, fontWeight: active ? '800' : '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

/** Placeholder block that gently pulses; static when the system asks to reduce motion. */
export function Skeleton({ width, height, radius = 10, style }: { width: number | `${number}%`; height: number; radius?: number; style?: object }) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const pulse = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 750, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.55, duration: 750, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduce]);
  return <Animated.View accessible={false} style={[{ width, height, borderRadius: radius, borderCurve: 'continuous', backgroundColor: theme.elevated, opacity: reduce ? 0.8 : pulse }, style]} />;
}

export function AlbumSkeletons({ width, count = 4 }: { width: number; count?: number }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Carregando" style={{ flexDirection: 'row', gap: 12 }}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={{ width, gap: 6 }}>
          <Skeleton width={width} height={width} radius={Math.min(width * 0.19, 22)} />
          <Skeleton width="80%" height={12} />
          <Skeleton width="55%" height={10} />
        </View>
      ))}
    </View>
  );
}

export function RowSkeletons({ count = 8, round }: { count?: number; round?: boolean }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Carregando" style={{ gap: 8 }}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={[styles.row, { minHeight: rowHeight }]}>
          <Skeleton width={46} height={46} radius={round ? 23 : 9} />
          <View style={styles.grow}>
            <Skeleton width={`${55 + (index * 13) % 35}%`} height={13} />
            <Skeleton width={`${35 + (index * 17) % 30}%`} height={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function Message({ icon, title, detail, action }: { icon: IconName; title: string; detail?: string; action?: ReactNode }) {
  const theme = usePalette();
  return (
    <View style={styles.message} accessibilityLiveRegion="polite">
      <View style={[styles.messageIcon, { backgroundColor: theme.accentSoft }]}><Icon name={icon} color={theme.accent} size={22} /></View>
      <Text style={[common.heading, { color: theme.ink, textAlign: 'center' }]}>{title}</Text>
      {detail ? <Text style={[common.body, { color: theme.muted, textAlign: 'center', maxWidth: 320 }]}>{detail}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorMessage({ error, retry }: { error: string; retry?: () => void }) {
  return <Message icon="offline" title="Não foi possível carregar" detail={error}
    action={retry ? <Action label="Tentar novamente" icon="refresh" onPress={retry} secondary /> : undefined} />;
}

export function Separator() {
  return <View style={{ height: 2 }} />;
}

const styles = StyleSheet.create({
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: pagePadding - 6 },
  headerTitle: { fontSize: 20, fontWeight: '800', letterSpacing: -0.4, paddingHorizontal: 6 },
  sectionTitle: { minHeight: minTarget, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: pagePadding },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: pagePadding },
  trackRow: { minHeight: rowHeight, flexDirection: 'row', alignItems: 'center', paddingLeft: pagePadding, paddingRight: 6 },
  trackMain: { flex: 1, minWidth: 0, minHeight: rowHeight, flexDirection: 'row', alignItems: 'center', gap: 12 },
  numberSlot: { width: 28, alignItems: 'center', justifyContent: 'center' },
  search: { minHeight: 52, paddingLeft: 14, paddingRight: 4, borderRadius: 16, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, gap: 8, flexDirection: 'row', alignItems: 'center' },
  chip: { minHeight: minTarget, paddingHorizontal: 16, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  sortBarWrap: { paddingBottom: 6, gap: 4 },
  sortBar: { paddingHorizontal: pagePadding, gap: 6, alignItems: 'center' },
  sortIconLead: { paddingRight: 2, justifyContent: 'center', alignItems: 'center' },
  sortPill: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sortNote: { paddingHorizontal: pagePadding, fontSize: 12 },
  filterCollapsed: { paddingHorizontal: pagePadding, paddingBottom: 6, flexDirection: 'row' },
  filterChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterExpanded: { paddingHorizontal: pagePadding, paddingBottom: 8, gap: 4 },
  message: { alignItems: 'center', justifyContent: 'center', padding: 28, gap: 10 },
  messageIcon: { width: 48, height: 48, borderRadius: 16, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});

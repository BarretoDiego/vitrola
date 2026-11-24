import {
  createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode,
} from 'react';
import Slider from '@react-native-community/slider';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator, Alert, Animated, Easing, FlatList, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions,
  type GestureResponderHandlers,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getActiveLyricIndex, getLyricsLines, useMedia, useMediaLibrary, type MediaTrack } from '../media';
import { useNav } from '../nav';
import { useActions } from './actions';
import { TrackCover } from './components';
import { Artwork, Icon, IconButton, common, formatTime, usePalette, type IconName } from './primitives';
import { LiveWave, ProgressWave, useReducedMotion } from './waveform';

type LyricLoader = (trackId: string) => Promise<MediaTrack['lyrics']>;
type Pane = 'playback' | 'lyrics' | 'queue';

function audioIcon(track: MediaTrack | null): IconName {
  return track?.kind === 'podcast' ? 'podcast' : track?.kind === 'radio' ? 'radio' : 'music';
}

/* ---------- Sheet: the full-screen player slides over the app and follows the finger ---------- */

type Sheet = { y: Animated.Value; mounted: boolean; openPan: GestureResponderHandlers; closePan: GestureResponderHandlers };
const SheetContext = createContext<Sheet | null>(null);

function useSheet() {
  const sheet = useContext(SheetContext);
  if (!sheet) throw new Error('PlayerSheetProvider ausente.');
  return sheet;
}

export function PlayerSheetProvider({ children }: { children: ReactNode }) {
  const { height } = useWindowDimensions();
  const nav = useNav();
  const reduce = useReducedMotion();
  const y = useRef(new Animated.Value(height)).current;
  const [mounted, setMounted] = useState(false);
  const dragging = useRef(false);
  const latest = useRef({ height, reduce, nav });
  latest.current = { height, reduce, nav };

  const settle = useCallback((to: 'open' | 'closed') => {
    const { height: size, reduce: still } = latest.current;
    Animated.timing(y, {
      toValue: to === 'open' ? 0 : size, duration: still ? 0 : to === 'open' ? 280 : 220,
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && to === 'closed' && !latest.current.nav.playerOpen) setMounted(false);
    });
  }, [y]);

  useEffect(() => {
    if (dragging.current) return;
    if (nav.playerOpen) {
      setMounted(true);
      settle('open');
    } else {
      settle('closed');
    }
  }, [nav.playerOpen, settle]);

  useEffect(() => {
    if (!nav.playerOpen) y.setValue(height);
  }, [height, nav.playerOpen, y]);

  const openPan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy < -10 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderGrant: () => { dragging.current = true; setMounted(true); },
    onPanResponderMove: (_, g) => y.setValue(Math.max(0, Math.min(latest.current.height, latest.current.height + g.dy))),
    onPanResponderRelease: (_, g) => {
      dragging.current = false;
      if (g.dy < -latest.current.height * 0.1 || g.vy < -0.5) {
        latest.current.nav.openPlayer();
        settle('open');
      } else settle('closed');
    },
    onPanResponderTerminate: () => {
      dragging.current = false;
      settle(latest.current.nav.playerOpen ? 'open' : 'closed');
    },
  }).panHandlers, [settle, y]);

  const closePan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 10 && g.dy > Math.abs(g.dx) * 1.5,
    onPanResponderGrant: () => { dragging.current = true; },
    onPanResponderMove: (_, g) => y.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_, g) => {
      dragging.current = false;
      if (g.dy > latest.current.height * 0.15 || g.vy > 0.6) latest.current.nav.closePlayer();
      else settle('open');
    },
    onPanResponderTerminate: () => {
      dragging.current = false;
      settle('open');
    },
  }).panHandlers, [settle, y]);

  const value = useMemo(() => ({ y, mounted, openPan, closePan }), [y, mounted, openPan, closePan]);
  return <SheetContext.Provider value={value}>{children}</SheetContext.Provider>;
}

/** Mounted while open or animating; slides in from the bottom. */
export function PlayerLayer({ loadLyrics }: { loadLyrics: LyricLoader }) {
  const sheet = useSheet();
  const theme = usePalette();
  const nav = useNav();
  if (!sheet.mounted) return null;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, transform: [{ translateY: sheet.y }] }]}
      pointerEvents={nav.playerOpen ? 'auto' : 'none'} accessibilityViewIsModal={nav.playerOpen}
      importantForAccessibility={nav.playerOpen ? 'yes' : 'no-hide-descendants'}>
      <Player loadLyrics={loadLyrics} />
    </Animated.View>
  );
}

/* ---------- Mini player ---------- */

export function MiniPlayer() {
  const theme = usePalette();
  const nav = useNav();
  const sheet = useSheet();
  const media = useMedia();
  const { track, isPlaying, isLoading, duration, position, error } = media;
  const ratio = duration > 0 && track?.kind !== 'radio' ? Math.max(0, Math.min(1, position / duration)) : 0;
  if (!track) return null;
  return (
    <View {...sheet.openPan} style={[styles.mini, { backgroundColor: theme.elevated, borderColor: theme.border }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Abrir player. Tocando ${track.title}${track.artist ? `, ${track.artist}` : ''}`}
        accessibilityHint="Abre o player em tela cheia" onPress={nav.openPlayer}
        style={({ pressed }) => [styles.miniMain, { opacity: pressed ? 0.75 : 1 }]}>
        <TrackCover track={track} size={44} />
        <View style={styles.shrink}>
          <Text style={[styles.rowTitle, { color: theme.ink }]} numberOfLines={1}>{track.title}</Text>
          <Text style={{ color: error ? theme.danger : theme.muted, fontSize: 12 }} numberOfLines={1}>
            {error ? 'Falha na reprodução' : isLoading ? 'Carregando…' : track.artist ?? (track.kind === 'radio' ? 'Ao vivo' : '')}
          </Text>
        </View>
      </Pressable>
      {isLoading
        ? <View style={styles.miniLoading} accessibilityRole="progressbar" accessibilityLabel="Carregando áudio"><ActivityIndicator size="small" color={theme.accent} /></View>
        : <IconButton name={isPlaying ? 'pause' : error ? 'refresh' : 'play'}
            label={isPlaying ? 'Pausar' : error ? 'Tentar reproduzir novamente' : 'Reproduzir'} onPress={() => void media.toggle()} color={theme.ink} />}
      <View style={[styles.miniTrack, { backgroundColor: theme.border }]} accessible={false}>
        <View style={{ width: `${ratio * 100}%`, height: '100%', backgroundColor: theme.accent }} />
      </View>
    </View>
  );
}

/* ---------- Full player ---------- */

function Player({ loadLyrics }: { loadLyrics: LyricLoader }) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const sheet = useSheet();
  const { width, height, fontScale } = useWindowDimensions();
  const { track } = useMediaLibrary();
  const [pane, setPane] = useState<Pane>('playback');
  const wide = width >= 850 || (width >= 680 && width > height);
  const hasLyrics = track?.kind === 'song' || track?.kind === undefined;
  const side: Exclude<Pane, 'playback'> = pane === 'queue' || !hasLyrics ? 'queue' : 'lyrics';
  const active: Pane = pane === 'lyrics' && !hasLyrics ? 'playback' : pane;
  const toggle = (next: Exclude<Pane, 'playback'>) => setPane(current => current === next ? 'playback' : next);
  const title = track?.kind === 'radio' ? 'Rádio ao vivo' : track?.kind === 'podcast' ? 'Podcast' : track?.album ? `Tocando de ${track.album}` : 'Tocando agora';

  return (
    <LinearGradient colors={theme.hero} locations={[0, 0.47, 1]} style={styles.fill}>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom', 'left', 'right']}>
        <View {...sheet.closePan} style={styles.playerHeader}>
          <IconButton name="collapse" label="Minimizar player" onPress={nav.closePlayer} />
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.ink }]}>{title}</Text>
          {track && track.kind !== 'radio'
            ? <IconButton name="dots" label="Mais opções da faixa" onPress={() => actions.track(track)} />
            : <View style={{ width: 44 }} />}
        </View>
        {wide ? (
          <View style={[styles.fill, styles.columns]}>
            <View style={styles.fill}>
              <NowPlaying key={track?.id ?? 'none'} wide big={Math.min(height * 0.4, 360)} />
              <Controls wide pane={side} onPane={toggle} width={Math.min(width * 0.45, 520)} />
            </View>
            <View style={[styles.fill, styles.sidePanel, { backgroundColor: theme.background, borderColor: theme.border }]}>
              {side === 'queue' ? <Queue /> : <Lyrics key={track?.id ?? 'none'} loadLyrics={loadLyrics} />}
            </View>
          </View>
        ) : (
          <View style={styles.fill}>
            <View style={styles.fill}>
              {active === 'playback' ? <NowPlaying key={track?.id ?? 'none'} big={Math.min(width - 48, height * 0.42, 420)} /> : (
                <>
                  {active === 'lyrics' ? <CompactTrack /> : null}
                  <View style={styles.fill}>
                    {active === 'queue' ? <Queue /> : <Lyrics key={track?.id ?? 'none'} loadLyrics={loadLyrics} />}
                  </View>
                </>
              )}
            </View>
            <Controls pane={active} onPane={toggle} width={Math.min(width - 40, 520)} compact={height < 640 || fontScale > 1.3} />
          </View>
        )}
      </SafeAreaView>
    </LinearGradient>
  );
}

function CompactTrack() {
  const theme = usePalette();
  const { track } = useMediaLibrary();
  if (!track) return null;
  return (
    <View style={styles.compactTrack}>
      <TrackCover track={track} size={44} />
      <View style={styles.shrink}>
        <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.ink }]}>{track.title}</Text>
        {track.artist ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{track.artist}</Text> : null}
      </View>
    </View>
  );
}

function NowPlaying({ big, wide }: { big: number; wide?: boolean }) {
  const theme = usePalette();
  const nav = useNav();
  const sheet = useSheet();
  const media = useMedia();
  const { track, isOfflinePlayback, isAdaptivePlayback } = media;
  const size = Math.max(160, big);
  const quality = track?.kind === 'radio' ? 'Ao vivo' : track?.kind === 'preview' ? 'Prévia'
    : isOfflinePlayback ? 'Offline' : isAdaptivePlayback ? 'Streaming adaptativo' : undefined;
  return (
    <View {...sheet.closePan} style={[styles.now, wide && { justifyContent: 'center' }]}>
      <View style={[styles.coverShadow, { width: size, height: size }]}>
        <Artwork size={size} uri={track?.artworkUri} headers={track?.artworkHeaders} seed={track?.title} icon={audioIcon(track)} />
      </View>
      <View style={styles.labels}>
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.trackTitle, { color: theme.ink }]}>{track?.title ?? 'Escolha o que ouvir'}</Text>
        {track?.artist ? (
          track.artistId
            ? <Pressable accessibilityRole="link" accessibilityLabel={`Ir para ${track.artist}`} style={styles.artistLink}
                onPress={() => nav.go({ name: 'artist', id: track.artistId!, title: track.artist })}>
                <Text numberOfLines={1} style={{ color: theme.accent, fontWeight: '700', fontSize: 17 }}>{track.artist}</Text>
              </Pressable>
            : <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 17 }}>{track.artist}</Text>
        ) : null}
        {quality ? <Text style={{ color: track?.kind === 'radio' ? theme.online : theme.muted, fontWeight: '700', fontSize: 12 }}>{quality}</Text> : null}
      </View>
    </View>
  );
}

const Controls = memo(function Controls({ pane, onPane, width, wide, compact }: {
  pane: Pane; onPane: (pane: 'lyrics' | 'queue') => void; width: number; wide?: boolean; compact?: boolean;
}) {
  const theme = usePalette();
  const media = useMedia();
  const { track, duration, position, isLoading, isPlaying, queue, queueIndex, shuffle, repeat } = media;
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<number>();
  const seekWidth = useRef(0);
  useEffect(() => { setScrub(null); setHover(undefined); }, [track?.id]);
  const download = track ? media.downloads[track.id] : undefined;
  const seekable = duration > 0 && track?.kind !== 'radio' && !isLoading;
  const viewPosition = Math.min(duration || 0, scrub ?? position ?? 0);
  const song = track?.kind === 'song' || track?.kind === undefined;
  const podcast = track?.kind === 'podcast';
  const live = track?.kind === 'radio';
  const lyricsAvailable = song;
  const downloadable = !!track && (!!track.download || !!download) && !live;
  const busy = download?.status === 'queued' || download?.status === 'downloading';
  const play = isPlaying ? 'pause' : media.error ? 'refresh' : 'play';

  function toggleDownload(selected: MediaTrack) {
    if (busy) void media.cancelDownload(selected.id);
    else if (download?.status === 'ready') Alert.alert('Remover download?', 'A cópia offline será removida do aparelho.', [
      { text: 'Cancelar', style: 'cancel' }, { text: 'Remover', style: 'destructive', onPress: () => void media.removeDownload(selected.id) },
    ]);
    else void media.downloadTrack(selected);
  }

  return (
    <View style={[styles.controls, { width }, compact && { gap: 4 }]}>
      {track && !live ? (
        <View style={styles.timeline}>
          <View style={styles.seekArea} onLayout={event => { seekWidth.current = event.nativeEvent.layout.width; }}
            onPointerMove={event => {
              const { pointerType, offsetX } = event.nativeEvent;
              if (seekable && pointerType === 'mouse' && seekWidth.current > 20) setHover(Math.max(0, Math.min(1, (offsetX - 10) / (seekWidth.current - 20))));
            }} onPointerLeave={() => setHover(undefined)}>
            {seekable ? <ProgressWave progress={viewPosition / duration} playing={isPlaying && scrub === null}
              zoom={scrub !== null ? viewPosition / duration : hover} /> : null}
            <Slider accessibilityLabel="Posição da reprodução" accessibilityHint="Ajuste para avançar ou voltar na faixa"
              value={viewPosition} minimumValue={0} maximumValue={Math.max(duration, 1)} tapToSeek thumbSize={12}
              minimumTrackTintColor={seekable ? 'transparent' : theme.accent} maximumTrackTintColor={seekable ? 'transparent' : theme.border}
              thumbTintColor={theme.accent} disabled={!seekable} onSlidingStart={setScrub} onValueChange={setScrub}
              onSlidingComplete={seconds => { setScrub(null); void media.seek(seconds); }} style={styles.slider} />
          </View>
          <View style={styles.timelineLabels}>
            <Text style={[styles.time, { color: theme.muted }]}>{formatTime(seekable && hover !== undefined && scrub === null ? hover * duration : viewPosition)}</Text>
            <Text style={[styles.time, { color: theme.muted }]}>{formatTime(duration)}</Text>
          </View>
        </View>
      ) : null}
      {live ? <LiveWave playing={isPlaying && !isLoading} /> : null}

      <View style={styles.transport}>
        {song || podcast ? <IconButton name="shuffle" label={shuffle ? 'Desativar aleatório' : 'Ativar aleatório'} active={shuffle}
          disabled={queue.length < 2} onPress={() => media.setShuffle(!shuffle)} /> : <View style={styles.slot} />}
        {podcast
          ? <IconButton name="replay" label="Voltar 5 segundos" disabled={!seekable} onPress={() => void media.seek(Math.max(0, position - 5))} />
          : <IconButton name="backward" label="Faixa anterior" disabled={!track || (queueIndex <= 0 && repeat !== 'all' && position <= 3)}
              onPress={() => void media.previous()} />}
        <View style={styles.playSlot}>
          {isLoading
            ? <View style={[styles.playButton, { backgroundColor: theme.accent }]} accessibilityRole="progressbar" accessibilityLabel="Carregando áudio">
                <ActivityIndicator color={theme.accentInk} />
              </View>
            : <IconButton name={play} label={isPlaying ? 'Pausar' : media.error ? 'Tentar reproduzir novamente' : 'Reproduzir'} prominent size={64}
                disabled={!track} onPress={() => void media.toggle()} />}
        </View>
        {podcast
          ? <IconButton name="advance" label="Avançar 5 segundos" disabled={!seekable} onPress={() => void media.seek(Math.min(duration, position + 5))} />
          : <IconButton name="forward" label="Próxima faixa" disabled={queue.length < 2 || (queueIndex + 1 >= queue.length && repeat !== 'all')}
              onPress={() => void media.next()} />}
        {song ? <IconButton name={repeat === 'one' ? 'repeatOne' : 'repeat'}
          label={repeat === 'off' ? 'Ativar repetição' : repeat === 'all' ? 'Repetir faixa atual' : 'Desativar repetição'} active={repeat !== 'off'}
          onPress={() => media.setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off')} /> : <View style={styles.slot} />}
      </View>

      {wide ? (
        <View style={styles.volume}>
          <Icon name="speaker" color={theme.muted} size={18} />
          <Slider accessibilityLabel="Volume do player" minimumValue={0} maximumValue={1} value={media.volume}
            minimumTrackTintColor={theme.accent} maximumTrackTintColor={theme.border} thumbTintColor={theme.accent}
            onValueChange={media.setVolume} style={{ height: 36, flex: 1 }} />
        </View>
      ) : null}

      <View style={styles.utility}>
        <IconButton name="lyrics" label={pane === 'lyrics' ? 'Fechar letra' : 'Letra'} active={pane === 'lyrics'} disabled={!lyricsAvailable}
          onPress={() => onPane('lyrics')} />
        {downloadable && track ? (
          <IconButton name={download?.status === 'ready' ? 'downloaded' : busy ? 'stop' : 'download'}
            label={download?.status === 'ready' ? 'Remover download' : busy ? 'Cancelar download' : 'Baixar para ouvir offline'}
            active={download?.status === 'ready'} onPress={() => toggleDownload(track)} />
        ) : <View style={styles.slot} />}
        <IconButton name="playlist" label={pane === 'queue' ? 'Fechar fila' : 'Fila: a seguir'} active={pane === 'queue'} onPress={() => onPane('queue')} />
      </View>
      {isLoading ? <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.muted }]}>Carregando áudio…</Text> : null}
      {download?.status === 'downloading' ? (
        <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.muted }]}>
          {download.progress === null ? 'Baixando faixa…' : `Baixando faixa · ${Math.round(download.progress * 100)}%`}
        </Text>
      ) : null}
      {media.error || download?.error
        ? <Text selectable accessibilityLiveRegion="polite" style={[styles.status, { color: theme.danger }]}>{media.error ?? download?.error}</Text> : null}
    </View>
  );
});

/* ---------- Lyrics ---------- */

function Lyrics({ loadLyrics }: { loadLyrics: LyricLoader }) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const { track, position, seek } = useMedia();
  const [loaded, setLoaded] = useState<MediaTrack['lyrics']>();
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  const [follow, setFollow] = useState(true);
  const trackId = track?.id;
  const initial = track?.lyrics;
  const song = track?.kind === undefined || track.kind === 'song';
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<number, number>>({});
  const lines = useMemo(() => getLyricsLines(initial ?? loaded), [initial, loaded]);
  const timed = song && lines.some(line => line.time !== null);
  const activeLine = timed ? getActiveLyricIndex(lines, position) : -1;

  useEffect(() => {
    if (!trackId || !song || initial) return;
    let mounted = true;
    setState('loading');
    void loadLyrics(trackId).then(value => {
      if (!mounted) return;
      setLoaded(value);
      setState('ready');
    }, () => mounted && setState('error'));
    return () => { mounted = false; };
  }, [attempt, initial, loadLyrics, song, trackId]);

  useEffect(() => {
    const y = offsets.current[activeLine];
    if (follow && activeLine >= 0 && y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - 26), animated: !reduce });
  }, [activeLine, follow, reduce]);

  return (
    <>
      <View style={styles.paneHeader}>
        <View style={styles.shrink}>
          <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Letra</Text>
          {lines.length > 0 ? <Text style={[common.body, { color: theme.muted }]}>{timed ? 'Sincronizada com a faixa' : 'Letra sem marcações de tempo'}</Text> : null}
        </View>
        {timed && !follow ? (
          <Pressable accessibilityRole="button" onPress={() => setFollow(true)} style={[styles.followButton, { backgroundColor: theme.elevated }]}>
            <Text style={{ color: theme.ink, fontWeight: '700' }}>Acompanhar</Text>
          </Pressable>
        ) : null}
      </View>
      {lines.length > 0 ? (
        <ScrollView ref={scroll} onScrollBeginDrag={() => setFollow(false)} contentContainerStyle={styles.lyricList}>
          {lines.map((line, index) => {
            const selected = index === activeLine;
            return (
              <Pressable key={index} disabled={!timed || line.time === null}
                onPress={() => { if (line.time !== null) { setFollow(true); void seek(line.time); } }}
                onLayout={({ nativeEvent }) => {
                  offsets.current[index] = nativeEvent.layout.y;
                  if (index === activeLine && follow) scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 26), animated: false });
                }}
                accessibilityRole={timed && line.time !== null ? 'button' : undefined} accessibilityState={{ selected: selected || undefined }}
                accessibilityHint={timed && line.time !== null ? `Ir para ${formatTime(line.time)}` : undefined}
                style={[styles.lyric, { backgroundColor: selected ? theme.accentSoft : 'transparent' }]}>
                <Text style={{ color: selected ? theme.accent : theme.muted, fontWeight: selected ? '800' : '500', fontSize: 21, lineHeight: 29 }}>{line.text}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.message}>
          <Icon name="lyrics" size={32} color={theme.accent} />
          <Text style={{ color: theme.muted, textAlign: 'center' }} accessibilityLiveRegion="polite">
            {!track ? 'Reproduza uma faixa para ver a letra.' : state === 'loading' ? 'Buscando letra…'
              : state === 'error' ? 'Não foi possível buscar a letra.' : 'Não há letra disponível para este áudio.'}
          </Text>
          {state === 'error' ? (
            <Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={[styles.followButton, { backgroundColor: theme.elevated }]}>
              <Text style={{ color: theme.ink, fontWeight: '700' }}>Tentar novamente</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </>
  );
}

/* ---------- Queue ("A seguir"): jump, reorder and remove upcoming entries ---------- */

type QueueRow = { type: 'title'; id: string; label: string; detail?: string } | { type: 'current'; id: string } | { type: 'upcoming'; id: string; index: number };

function Queue() {
  const theme = usePalette();
  const { queue, queueIndex, jumpTo, moveUpcoming, removeUpcoming, isPlaying } = useMedia();
  const rows = useMemo<QueueRow[]>(() => {
    const list: QueueRow[] = [];
    if (queueIndex >= 0 && queue[queueIndex]) list.push({ type: 'title', id: 't-now', label: 'Tocando agora' }, { type: 'current', id: 'current' });
    const upcoming = queue.length - queueIndex - 1;
    if (upcoming > 0) {
      list.push({ type: 'title', id: 't-next', label: 'A seguir', detail: `${upcoming} ${upcoming === 1 ? 'faixa' : 'faixas'}` });
      for (let index = queueIndex + 1; index < queue.length; index++) list.push({ type: 'upcoming', id: `u-${index}-${queue[index].id}`, index });
    }
    return list;
  }, [queue, queueIndex]);

  return (
    <FlatList data={rows} keyExtractor={row => row.id} contentContainerStyle={{ paddingBottom: 12 }}
      ListEmptyComponent={<Text style={[common.body, { color: theme.muted, padding: 16 }]}>A fila está vazia.</Text>}
      renderItem={({ item }) => {
        if (item.type === 'title') {
          return (
            <View style={styles.queueTitle}>
              <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>{item.label}</Text>
              {item.detail ? <Text style={{ color: theme.muted }}>{item.detail}</Text> : null}
            </View>
          );
        }
        if (item.type === 'current') {
          const track = queue[queueIndex];
          return (
            <View style={[styles.queueRow, { backgroundColor: theme.accentSoft, gap: 12, paddingRight: 16 }]}>
              <TrackCover track={track} size={44} />
              <View style={styles.shrink}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.accent }]}>{track.title}</Text>
                {track.artist ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{track.artist}</Text> : null}
              </View>
              <Icon name={isPlaying ? 'sound' : 'play'} color={theme.accent} size={18} />
            </View>
          );
        }
        const track = queue[item.index];
        const first = item.index === queueIndex + 1;
        const last = item.index === queue.length - 1;
        return (
          <View style={styles.queueRow}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Tocar ${track.title} agora`} onPress={() => jumpTo(item.index)}
              style={({ pressed }) => [styles.queueMain, { opacity: pressed ? 0.65 : 1 }]}>
              <TrackCover track={track} size={44} />
              <View style={styles.shrink}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.ink }]}>{track.title}</Text>
                {track.artist ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{track.artist}</Text> : null}
              </View>
            </Pressable>
            <IconButton name="up" label={`Mover ${track.title} para cima`} disabled={first} onPress={() => moveUpcoming(item.index, item.index - 1)} />
            <IconButton name="down" label={`Mover ${track.title} para baixo`} disabled={last} onPress={() => moveUpcoming(item.index, item.index + 1)} />
            <IconButton name="close" label={`Remover ${track.title} da fila`} onPress={() => removeUpcoming(item.index)} />
          </View>
        );
      }} />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  shrink: { flex: 1, minWidth: 0, gap: 2 },
  slot: { width: 44, height: 44 },
  rowTitle: { fontSize: 15, fontWeight: '700' },
  mini: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, borderCurve: 'continuous', paddingRight: 4, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  miniMain: { flex: 1, minWidth: 0, minHeight: 60, paddingVertical: 8, paddingLeft: 8, gap: 12, alignItems: 'center', flexDirection: 'row' },
  miniLoading: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  miniTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  playerHeader: { paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '700' },
  columns: { flexDirection: 'row', gap: 12, paddingHorizontal: 14 },
  sidePanel: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden', marginBottom: 8 },
  now: { flex: 1, alignItems: 'center', justifyContent: 'space-evenly', paddingHorizontal: 24, gap: 12 },
  coverShadow: { borderRadius: 18, boxShadow: '0 12px 28px rgba(0,0,0,0.35)' },
  labels: { alignSelf: 'stretch', alignItems: 'center', gap: 2 },
  trackTitle: { fontSize: 24, fontWeight: '800', textAlign: 'center', letterSpacing: -0.5 },
  artistLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  compactTrack: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 8 },
  controls: { alignSelf: 'center', gap: 6, paddingBottom: 8 },
  timeline: { gap: 0 },
  seekArea: { height: 38, justifyContent: 'center' },
  slider: { height: 38, width: '100%' },
  timelineLabels: { paddingHorizontal: 10, flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  transport: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  playSlot: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  playButton: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  utility: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 8 },
  status: { textAlign: 'center', fontSize: 13 },
  paneHeader: { padding: 16, paddingBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 9 },
  followButton: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center' },
  message: { alignItems: 'center', gap: 12, padding: 25 },
  lyricList: { paddingHorizontal: 14, paddingBottom: 48, gap: 5 },
  lyric: { borderRadius: 13, borderCurve: 'continuous', paddingVertical: 8, paddingHorizontal: 12 },
  queueTitle: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  queueRow: { minHeight: 60, paddingLeft: 16, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 4 },
  queueMain: { flex: 1, minWidth: 0, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12 },
});

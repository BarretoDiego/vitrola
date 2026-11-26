import {
  createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode,
} from 'react';
import Slider from '@react-native-community/slider';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AccessibilityInfo, ActivityIndicator, Alert, Animated, BackHandler, Easing, FlatList, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View,
  useColorScheme, useWindowDimensions, type GestureResponderHandlers,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDiscoteca } from '../data';
import {
  buildSignalPath, formatOffsetSeconds, getActiveLyricIndex, getLyricsLines, PLAYBACK_RATES, useMedia, useMediaLibrary,
  type MediaTrack, type ResolvedLyricsResult, type SignalPath, type SignalQualityTier,
} from '../media';
import { formatResumeBanner } from '../media/queue-sync';
import { useNav } from '../nav';
import { useActions } from './actions';
import { deriveArtworkPalette, type ArtworkPalette } from './artwork-palette';
import { alpha, useAmbientPalette } from './ambient';
import { TrackCover, useWide } from './components';
import { Cover3D } from './cover-3d';
import { FilamentStage, type OrbitPose } from './media-3d/filament-stage';
import { EqualizerSheet } from './equalizer-sheet';
import { mediaStyleLabels, mediaStyles, resolveMediaStyle, type MediaStyle } from '../media/media-style';
import { downloadSize } from './download-size';
import { GlassSurface } from './glass';
import { hapticLight, hapticMedium, hapticSelection, hapticSuccess, hapticWarning } from './haptics';
import { LyricShareCardModal } from './lyric-share-card';
import { Icon, IconButton, common, formatTime, usePalette, type IconName } from './primitives';
import { AudioAura, LiveWave, ProgressWave, useReducedMotion } from './waveform';

type Pane = 'playback' | 'queue' | 'lyrics' | 'credits';
type PanelTab = Exclude<Pane, 'playback'>;
type PlayerOverlay = 'signal' | 'sleep' | 'speed' | 'media' | 'equalizer';

const TRANSLATION_CHOICES = [
  { code: 'pt-BR', label: 'Português' },
  { code: 'en', label: 'Inglês' },
  { code: 'es', label: 'Espanhol' },
  { code: 'ja', label: 'Japonês' },
  { code: 'fr', label: 'Francês' },
  { code: 'de', label: 'Alemão' },
] as const;

const SLEEP_OPTIONS: ReadonlyArray<{ label: string; value: number | 'endOfTrack' | null }> = [
  { label: 'Desativado', value: null },
  { label: 'Fim da faixa atual', value: 'endOfTrack' },
  { label: '15 minutos', value: 15 },
  { label: '30 minutos', value: 30 },
  { label: '45 minutos', value: 45 },
  { label: '60 minutos', value: 60 },
];

function audioIcon(track: MediaTrack | null): IconName {
  return track?.kind === 'podcast' ? 'podcast' : track?.kind === 'radio' ? 'radio' : 'music';
}

function formatSleepCountdown(mode: 'off' | 'endOfTrack' | 'minutes', endsAt: number | null, now: number): string | null {
  if (mode === 'off') return null;
  if (mode === 'endOfTrack') return 'Fim da faixa';
  if (!endsAt) return null;
  const remainingSec = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const min = Math.floor(remainingSec / 60);
  const sec = String(remainingSec % 60).padStart(2, '0');
  return `${min}:${sec}`;
}

/* ---------- Non-intrusive "Retomar de [Aparelho]" Remote Resume Banner ---------- */

export function RemoteResumeBanner() {
  const theme = usePalette();
  const { remoteResumeOffer, acceptRemoteResume, dismissRemoteResume } = useMedia();
  if (!remoteResumeOffer) return null;
  const banner = formatResumeBanner(remoteResumeOffer);
  return (
    <View style={styles.resumeOuter}>
      <GlassSurface interactive style={styles.resumeBanner} borderColor={theme.border}>
        <View style={styles.resumeIcon}>
          <Icon name="cloud" size={18} color={theme.accent} />
        </View>
        <View style={styles.shrink}>
          <Text numberOfLines={1} style={{ color: theme.ink, fontWeight: '800', fontSize: 13 }}>{banner.title}</Text>
          <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{banner.subtitle}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Retomar reprodução de ${remoteResumeOffer.deviceLabel}`}
          onPress={() => { hapticLight(); void acceptRemoteResume(); }}
          style={({ pressed }) => [styles.resumeBtn, { backgroundColor: theme.accent, opacity: pressed ? 0.78 : 1 }]}
        >
          <Text style={{ color: theme.accentInk, fontWeight: '800', fontSize: 12 }}>Retomar</Text>
        </Pressable>
        <IconButton name="close" label="Dispensar" size={34} color={theme.muted} onPress={() => { hapticLight(); dismissRemoteResume(); }} />
      </GlassSurface>
    </View>
  );
}

/* ---------- Animated Favorite Heart Button ---------- */

function FavoriteHeartButton({
  track,
  size = 44,
  iconSize = 22,
  inactiveColor,
}: {
  track: MediaTrack | null | undefined;
  size?: number;
  iconSize?: number;
  inactiveColor?: string;
}) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const actions = useActions();
  const { isStarred, toggleStar, annotationVersion } = useDiscoteca();
  const scale = useRef(new Animated.Value(1)).current;
  const ring = useRef(new Animated.Value(0)).current;

  const canLike = Boolean(track && track.mediaId && (track.kind === undefined || track.kind === 'song'));
  const starred = useMemo(() => (track ? isStarred(track) : false), [annotationVersion, isStarred, track]);

  const handlePress = useCallback(() => {
    if (!track || !canLike) return;
    const willStar = !starred;
    if (willStar) hapticSuccess();
    else hapticLight();

    if (!reduce) {
      scale.setValue(0.74);
      Animated.spring(scale, {
        toValue: 1,
        friction: 4,
        tension: 180,
        useNativeDriver: true,
      }).start();
      if (willStar) {
        ring.setValue(0);
        Animated.timing(ring, {
          toValue: 1,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      }
    }

    void toggleStar(track).then((result) => {
      if (!result.ok) {
        hapticWarning();
        actions.notify(result.error ?? 'Não foi possível salvar a curtida.');
      }
    });
  }, [actions, canLike, reduce, ring, scale, starred, toggleStar, track]);

  if (!canLike) return null;

  const ringScale = ring.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1.55] });
  const ringOpacity = ring.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.55, 0] });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={starred ? 'Remover curtida' : 'Curtir faixa'}
      accessibilityState={{ selected: starred }}
      onPress={handlePress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.72 : 1,
      })}
    >
      {!reduce ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.heartRing,
            {
              width: size * 0.75,
              height: size * 0.75,
              borderRadius: size * 0.375,
              borderColor: theme.coral,
              opacity: ringOpacity,
              transform: [{ scale: ringScale }],
            },
          ]}
        />
      ) : null}
      <Animated.View style={!reduce ? { transform: [{ scale }] } : undefined}>
        <Icon
          name={starred ? 'heartFill' : 'heart'}
          size={iconSize}
          color={starred ? theme.coral : (inactiveColor ?? theme.ink)}
        />
      </Animated.View>
    </Pressable>
  );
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
      toValue: to === 'open' ? 0 : size,
      duration: still ? 0 : to === 'open' ? 280 : 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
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
        hapticLight();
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
export function PlayerLayer() {
  const sheet = useSheet();
  const theme = usePalette();
  const nav = useNav();
  if (!sheet.mounted) return null;
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, transform: [{ translateY: sheet.y }] }]}
      pointerEvents={nav.playerOpen ? 'auto' : 'none'}
      accessibilityViewIsModal={nav.playerOpen}
      importantForAccessibility={nav.playerOpen ? 'yes' : 'no-hide-descendants'}
    >
      <Player />
    </Animated.View>
  );
}

/* ---------- Floating Glass MiniPlayer ---------- */

export function MiniPlayer() {
  const theme = usePalette();
  const nav = useNav();
  const sheet = useSheet();
  const media = useMedia();
  const wide = useWide();
  const { width } = useWindowDimensions();
  const showLike = wide || width >= 540;
  const palette = useAmbientPalette();
  const { track, isPlaying, isLoading, duration, position, error } = media;
  const ratio = duration > 0 && track?.kind !== 'radio' ? Math.max(0, Math.min(1, position / duration)) : 0;

  const swipeRef = useRef({ next: media.next, previous: media.previous, open: nav.openPlayer });
  swipeRef.current = { next: media.next, previous: media.previous, open: nav.openPlayer };

  const horizontalPan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 22 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8,
    onPanResponderRelease: (_, g) => {
      if (g.dx < -48) {
        hapticLight();
        void swipeRef.current.next();
      } else if (g.dx > 48) {
        hapticLight();
        void swipeRef.current.previous();
      }
    },
  }).panHandlers, []);

  if (!track) return null;
  return (
    <View {...sheet.openPan} style={styles.miniOuter}>
      <GlassSurface interactive style={styles.miniCapsule} borderColor={alpha(palette.accent, 0.24)}>
        <LinearGradient
          pointerEvents="none"
          colors={[alpha(palette.hero[0], 0.9), alpha(palette.hero[1], 0.35), alpha(palette.hero[2], 0)]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
        <View {...horizontalPan} style={styles.miniInner}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Abrir player. Tocando ${track.title}${track.artist ? `, ${track.artist}` : ''}`}
            accessibilityHint="Abre o player em tela cheia"
            onPress={() => { hapticLight(); nav.openPlayer(); }}
            style={({ pressed }) => [styles.miniMain, { opacity: pressed ? 0.76 : 1 }]}
          >
            <View style={[styles.miniCover, { boxShadow: `0 4px 12px ${alpha(palette.glow, 0.35)}` }]}>
              <TrackCover track={track} size={46} />
            </View>
            <View style={styles.shrink}>
              <Text style={[styles.rowTitle, { color: palette.ink }]} numberOfLines={1}>{track.title}</Text>
              <Text style={{ color: error ? theme.danger : palette.muted, fontSize: 12.5, fontWeight: '600' }} numberOfLines={1}>
                {error ? 'Falha na reprodução' : isLoading ? 'Carregando…' : track.artist ?? (track.kind === 'radio' ? 'Ao vivo' : '')}
              </Text>
            </View>
          </Pressable>
          {showLike ? <FavoriteHeartButton track={track} size={42} iconSize={20} /> : null}
          {isLoading ? (
            <View style={styles.miniLoading} accessibilityRole="progressbar" accessibilityLabel="Carregando áudio">
              <ActivityIndicator size="small" color={theme.accent} />
            </View>
          ) : (
            <IconButton
              name={isPlaying ? 'pause' : error ? 'refresh' : 'play'}
              label={isPlaying ? 'Pausar' : error ? 'Tentar reproduzir novamente' : 'Reproduzir'}
              onPress={() => { hapticLight(); void media.toggle(); }}
              color={palette.ink}
            />
          )}
          {track.kind !== 'radio' ? (
            <IconButton
              name="forward"
              label="Próxima faixa"
              onPress={() => { hapticLight(); void media.next(); }}
              size={40}
              color={palette.ink}
            />
          ) : null}
        </View>
        <View style={[styles.miniTrack, { backgroundColor: alpha(palette.ink, 0.1) }]} accessible={false}>
          <View style={{ width: `${ratio * 100}%`, height: '100%', borderRadius: 2, backgroundColor: palette.accent, boxShadow: `0 0 6px ${alpha(palette.accent, 0.8)}` }} />
        </View>
      </GlassSurface>
    </View>
  );
}

/* ---------- Dynamic Artwork Atmosphere Backdrop ---------- */

function ArtworkBackdrop({ palette }: { palette: ArtworkPalette }) {
  const reduce = useReducedMotion();
  const [layers, setLayers] = useState<{ prev: readonly [string, string, string]; curr: readonly [string, string, string] }>(() => ({
    prev: palette.hero,
    curr: palette.hero,
  }));
  const fade = useRef(new Animated.Value(1)).current;
  const heroKey = palette.hero.join('|');
  const lastKey = useRef(heroKey);

  useEffect(() => {
    if (lastKey.current === heroKey) return;
    lastKey.current = heroKey;
    setLayers((state) => ({ prev: state.curr, curr: palette.hero }));
    if (reduce) {
      fade.setValue(1);
      return;
    }
    fade.setValue(0);
    Animated.timing(fade, {
      toValue: 1,
      duration: 520,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [fade, heroKey, palette.hero, reduce]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={layers.prev} locations={[0, 0.48, 1]} style={StyleSheet.absoluteFill} />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
        <LinearGradient colors={layers.curr} locations={[0, 0.48, 1]} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </View>
  );
}

/* ---------- Full-Screen Now Playing ---------- */

function Player() {
  const theme = usePalette();
  const scheme = useColorScheme() === 'light' ? 'light' : 'dark';
  const nav = useNav();
  const actions = useActions();
  const sheet = useSheet();
  const { width, height, fontScale } = useWindowDimensions();
  const media = useMedia();
  const { track, isOfflinePlayback, isAdaptivePlayback, isLive, appliedReplayGainDb } = media;
  const [pane, setPane] = useState<Pane>('playback');
  const [overlay, setOverlay] = useState<PlayerOverlay | null>(null);
  const [playbackHeight, setPlaybackHeight] = useState(0);
  const [scrollHeight, setScrollHeight] = useState(0);
  const mediaButton = useRef<ComponentRef<typeof Pressable>>(null);
  const closeOverlay = useCallback(() => setOverlay(null), []);

  const wide = width >= 850 || (width >= 680 && width > height);
  const compactPlayback = height < 680 || fontScale > 1.3;
  const needsScroll = playbackHeight > 0 && scrollHeight - playbackHeight > 2;
  const hasLyrics = track?.kind === 'song' || track?.kind === undefined;
  const side: PanelTab = pane === 'playback' ? 'queue' : (pane === 'lyrics' && !hasLyrics ? 'queue' : pane);
  const active: Pane = pane === 'lyrics' && !hasLyrics ? 'playback' : pane;

  const returningToPlayback = !wide && active !== 'playback';
  useEffect(() => {
    if (!nav.playerOpen || !returningToPlayback || overlay) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setPane('playback');
      return true;
    });
    return () => back.remove();
  }, [nav.playerOpen, overlay, returningToPlayback]);

  const closeMedia = useCallback(() => {
    closeOverlay();
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => {
      if (enabled) requestAnimationFrame(() => {
        if (mediaButton.current) AccessibilityInfo.sendAccessibilityEvent(mediaButton.current, 'focus');
      });
    }, () => {});
  }, [closeOverlay]);

  const artworkPalette = useMemo(() => deriveArtworkPalette(track, scheme), [track, scheme]);
  const signalPath = useMemo(() => buildSignalPath(track, {
    isOfflinePlayback,
    isAdaptivePlayback,
    isLive,
    replayGainDb: appliedReplayGainDb,
  }), [appliedReplayGainDb, isAdaptivePlayback, isLive, isOfflinePlayback, track]);

  const toggleTab = useCallback((next: PanelTab) => {
    hapticSelection();
    setPane((current) => (wide ? next : current === next ? 'playback' : next));
  }, [wide]);

  const title = track?.kind === 'radio'
    ? 'Rádio ao vivo'
    : track?.kind === 'podcast'
      ? 'Podcast'
      : track?.album
        ? `Tocando de ${track.album}`
        : 'Tocando agora';

  const playbackVisible = nav.playerOpen && (wide || active === 'playback');

  const playback = (
    <>
      <NowPlaying
        wide={wide}
        scrollable={compactPlayback || needsScroll}
        active={playbackVisible}
        big={wide ? Math.min(height * 0.34, 310) : Math.min(width - 64, height * 0.34, 350)}
        palette={artworkPalette}
        signalPath={signalPath}
        mediaButton={mediaButton}
        onOpenSignalPath={() => { hapticSelection(); setOverlay('signal'); }}
        onOpenMediaStyle={() => { hapticSelection(); setOverlay('media'); }}
      />
      <Controls
        wide={wide}
        compact={compactPlayback}
        palette={artworkPalette}
        width={wide ? Math.min(width * 0.45, 520) : Math.min(width - 40, 520)}
        onOpenSleep={() => { hapticSelection(); setOverlay('sleep'); }}
        onOpenSpeed={() => { hapticSelection(); setOverlay('speed'); }}
        onOpenEqualizer={() => { hapticSelection(); setOverlay('equalizer'); }}
      />
    </>
  );
  const playbackLayout = (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={styles.playbackScroll}
      onLayout={({ nativeEvent }) => setPlaybackHeight(nativeEvent.layout.height)}
      onContentSizeChange={(_, contentHeight) => setScrollHeight(contentHeight)}
      scrollEnabled={needsScroll}
      nestedScrollEnabled
    >
      {playback}
    </ScrollView>
  );

  return (
    <View style={styles.fill}>
      <ArtworkBackdrop palette={artworkPalette} />
      <SafeAreaView
        style={styles.fill}
        edges={['top', 'bottom', 'left', 'right']}
        accessibilityElementsHidden={overlay !== null}
        importantForAccessibility={overlay === null ? 'auto' : 'no-hide-descendants'}
        pointerEvents={overlay === null ? 'auto' : 'none'}
      >
        <View {...sheet.closePan} style={styles.playerHeader}>
          <IconButton
            name={returningToPlayback ? 'back' : 'collapse'}
            label={returningToPlayback ? 'Voltar para Tocando agora' : 'Minimizar player'}
            onPress={() => {
              hapticLight();
              if (returningToPlayback) setPane('playback'); else nav.closePlayer();
            }}
            color={artworkPalette.ink}
          />
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: artworkPalette.ink }]}>{title}</Text>
          {needsScroll && !returningToPlayback && track && !media.isLoading ? (
            <IconButton
              name={media.isPlaying ? 'pause' : media.error ? 'refresh' : 'play'}
              label={media.isPlaying ? 'Pausar' : media.error ? 'Tentar reproduzir novamente' : 'Reproduzir'}
              color={artworkPalette.ink}
              onPress={() => { hapticLight(); void media.toggle(); }}
            />
          ) : null}
          {track && track.kind !== 'radio'
            ? <IconButton name="dots" label="Mais opções da faixa" onPress={() => actions.track(track)} color={artworkPalette.ink} />
            : <View style={{ width: 44 }} />}
        </View>

        {wide ? (
          <View style={[styles.fill, styles.columns]}>
            {playbackLayout}
            <GlassSurface style={[styles.fill, styles.sidePanel]} borderColor={artworkPalette.border}>
              <PlayerTabBar active={side} hasLyrics={hasLyrics} palette={artworkPalette} onSelect={toggleTab} />
              <View style={styles.fill}>
                {side === 'queue' ? <Queue palette={artworkPalette} />
                  : side === 'lyrics' ? <Lyrics palette={artworkPalette} />
                  : <Credits palette={artworkPalette} signalPath={signalPath} onOpenSignalPath={() => { hapticSelection(); setOverlay('signal'); }} />}
              </View>
            </GlassSurface>
          </View>
        ) : (
          <View style={styles.fill}>
            {active === 'playback' ? playbackLayout : (
              <View style={styles.fill}>
                <CompactTrack palette={artworkPalette} />
                <View style={styles.fill}>
                  {active === 'queue' ? <Queue palette={artworkPalette} />
                    : active === 'lyrics' ? <Lyrics palette={artworkPalette} />
                    : <Credits palette={artworkPalette} signalPath={signalPath} onOpenSignalPath={() => { hapticSelection(); setOverlay('signal'); }} />}
                </View>
              </View>
            )}
            <View style={styles.footerBarWrap}>
              <GlassSurface style={styles.footerBar} borderColor={artworkPalette.border}>
                <PlayerTabBar active={active} hasLyrics={hasLyrics} palette={artworkPalette} onSelect={toggleTab} />
              </GlassSurface>
            </View>
          </View>
        )}
      </SafeAreaView>
      {overlay === 'signal' ? (
        <SignalPathSheet
          signalPath={signalPath}
          palette={artworkPalette}
          onClose={closeOverlay}
          accentFallback={theme.online}
        />
      ) : null}
      {overlay === 'sleep' ? (
        <SleepTimerSheet palette={artworkPalette} onClose={closeOverlay} />
      ) : null}
      {overlay === 'equalizer' ? (
        <EqualizerSheet palette={artworkPalette} onClose={closeOverlay} />
      ) : null}
      {overlay === 'media' ? (
        <MediaStyleSheet palette={artworkPalette} onClose={closeMedia} />
      ) : null}
      {overlay === 'speed' ? (
        <PlaybackSpeedSheet palette={artworkPalette} onClose={closeOverlay} />
      ) : null}
    </View>
  );
}

function PlayerTabBar({
  active,
  hasLyrics,
  palette,
  onSelect,
}: {
  active: Pane;
  hasLyrics: boolean;
  palette: ArtworkPalette;
  onSelect: (tab: PanelTab) => void;
}) {
  const reduce = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const stackLabel = fontScale > 1.3;
  const tabs: Array<{ id: PanelTab; label: string; icon: IconName; disabled?: boolean }> = [
    { id: 'queue', label: 'A seguir', icon: 'playlist' },
    { id: 'lyrics', label: 'Letras', icon: 'lyrics', disabled: !hasLyrics },
    { id: 'credits', label: 'Créditos', icon: 'info' },
  ];
  const index = tabs.findIndex((tab) => tab.id === active);
  const [width, setWidth] = useState(0);
  const slot = width / tabs.length;
  const position = useRef(new Animated.Value(Math.max(0, index))).current;
  const shown = useRef(new Animated.Value(index >= 0 ? 1 : 0)).current;

  useEffect(() => {
    const visible = index >= 0 ? 1 : 0;
    if (reduce) {
      if (index >= 0) position.setValue(index);
      shown.setValue(visible);
      return;
    }
    const animations = [Animated.timing(shown, { toValue: visible, duration: 180, useNativeDriver: true })];
    if (index >= 0) {
      animations.push(Animated.spring(position, { toValue: index, useNativeDriver: true, damping: 18, stiffness: 220, mass: 0.7 }));
    }
    Animated.parallel(animations).start();
  }, [index, position, reduce, shown]);

  return (
    <View accessibilityRole="tablist" style={styles.tabBar} onLayout={(event) => setWidth(event.nativeEvent.layout.width - 12)}>
      {slot > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.tabPill, {
            width: slot,
            backgroundColor: alpha(palette.accent, 0.2),
            borderColor: alpha(palette.accent, 0.4),
            boxShadow: `0 0 18px ${alpha(palette.accent, 0.28)}`,
            opacity: shown,
            transform: [
              { translateX: position.interpolate({ inputRange: [0, tabs.length - 1], outputRange: [0, slot * (tabs.length - 1)] }) },
              { scale: shown.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) },
            ],
          }]}
        />
      ) : null}
      {tabs.map((tab) => {
        const selected = active === tab.id;
        const color = selected ? palette.accent : palette.ink;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected, disabled: tab.disabled }}
            disabled={tab.disabled}
            onPress={() => { hapticSelection(); onSelect(tab.id); }}
            style={({ pressed }) => [styles.tabItem, stackLabel && styles.tabItemStacked, { opacity: tab.disabled ? 0.36 : pressed ? 0.7 : selected ? 1 : 0.78 }]}
          >
            <Icon name={tab.icon} size={17} color={color} />
            <Text
              numberOfLines={stackLabel ? 2 : 1}
              style={{ color, fontWeight: selected ? '800' : '700', fontSize: 13, letterSpacing: 0.2, textAlign: 'center' }}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function CompactTrack({ palette }: { palette: ArtworkPalette }) {
  const { track, isPlaying, toggle } = useMedia();
  if (!track) return null;
  return (
    <View style={styles.compactTrack}>
      <TrackCover track={track} size={44} />
      <View style={styles.shrink}>
        <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.ink }]}>{track.title}</Text>
        {track.artist ? <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 13 }}>{track.artist}</Text> : null}
      </View>
      <FavoriteHeartButton track={track} size={40} iconSize={20} inactiveColor={palette.ink} />
      <IconButton
        name={isPlaying ? 'pause' : 'play'}
        label={isPlaying ? 'Pausar' : 'Reproduzir'}
        onPress={() => { hapticLight(); void toggle(); }}
        size={40}
        color={palette.ink}
      />
    </View>
  );
}

function tierColor(tier: SignalQualityTier, palette: ArtworkPalette, onlineColor: string): string {
  if (tier === 'bitPerfect') return onlineColor;
  if (tier === 'enhanced') return palette.accent;
  return '#F4B860';
}

/** How far past the cover the audio aura can reach on each side (halo 1.18× scaled up to 1.18×). */
const auraOverflow = 0.2;

function NowPlaying({
  big,
  wide,
  scrollable,
  active,
  palette,
  signalPath,
  mediaButton,
  onOpenSignalPath,
  onOpenMediaStyle,
}: {
  big: number;
  wide?: boolean;
  scrollable: boolean;
  active: boolean;
  palette: ArtworkPalette;
  signalPath: SignalPath;
  mediaButton: React.RefObject<ComponentRef<typeof Pressable> | null>;
  onOpenSignalPath: () => void;
  onOpenMediaStyle: () => void;
}) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const sheet = useSheet();
  const { preferences, toggleStar } = useDiscoteca();
  const { track, isPlaying, next, previous, position, duration } = useMedia();
  const reduceMotion = useReducedMotion();
  const mediaStyle = resolveMediaStyle(preferences.mediaStyle, track?.year);
  const [orientation, setOrientation] = useState<{ style: typeof mediaStyle; pose: OrbitPose }>();
  const pose = orientation?.style === mediaStyle ? orientation.pose : 0;
  const setPose = useCallback((nextPose: OrbitPose) => setOrientation({ style: mediaStyle, pose: nextPose }), [mediaStyle]);
  const progressRef = useRef(0);
  progressRef.current = duration > 0 && track?.kind !== 'radio' ? position / duration : 0;
  const size = Math.max(160, big);
  const showCover = mediaStyle === 'cover' || mediaStyle === 'sleeve';
  const stageHeight = !showCover && !wide && size >= 240 ? size + 16 : size;
  const dotColor = tierColor(signalPath.tier, palette, theme.online);
  const canLike = Boolean(track && track.mediaId && (track.kind === undefined || track.kind === 'song'));

  const handleDoubleTapLike = useCallback(() => {
    if (!track || !canLike) return;
    void toggleStar(track).then((result) => {
      if (!result.ok) {
        hapticWarning();
        actions.notify(result.error ?? 'Não foi possível salvar a curtida.');
      } else {
        actions.notify(result.starred ? 'Adicionada às curtidas' : 'Removida das curtidas');
      }
    });
  }, [actions, canLike, toggleStar, track]);

  return (
    <View
      {...(!scrollable ? sheet.closePan : {})}
      style={[styles.now, wide && { justifyContent: 'center' }]}
    >
      <View style={[styles.coverStage, {
        width: showCover ? size : '100%',
        height: stageHeight,
        // The aura reaches ~1.4× the cover when the bass hits. In landscape this column is a
        // ScrollView, which clips anything past its edge, so keep that halo inside the column.
        marginVertical: wide ? Math.ceil(size * auraOverflow) : 0,
      }]}>
        <View pointerEvents="none" style={[styles.stageBackdrop, !showCover && { opacity: 0.28 }]}>
          <AudioAura
            size={size}
            color={palette.glow}
            accentColor={palette.accent}
            playing={isPlaying}
            active={active}
            enabled={preferences.visualizerMode === 'aura'}
          />
        </View>
        {showCover ? (
        <Cover3D
          // The sleeve + sliding disc span 1.27× the cover; shrink the cover so the pair fits.
          size={mediaStyle === 'sleeve' ? Math.round(size / 1.27) : size}
          uri={track?.artworkUri}
          headers={track?.artworkHeaders}
          seed={track?.title}
          trackId={track?.id}
          icon={audioIcon(track)}
          playing={isPlaying}
          active={active}
          vinylMode={mediaStyle === 'sleeve'}
          accentColor={palette.accent}
          canSwipe={Boolean(track && track.kind !== 'radio')}
          onSwipeNext={() => void next()}
          onSwipePrevious={() => void previous()}
          onDoubleTapLike={canLike ? handleDoubleTapLike : undefined}
        />
        ) : active ? (
          // The GPU scene only exists while the player is on screen (no render loop in the background).
          <FilamentStage
            key={mediaStyle}
            style={mediaStyle}
            height={stageHeight}
            trackId={track?.id}
            pose={pose}
            onPoseChange={setPose}
            artworkUri={track?.artworkUri}
            artworkHeaders={track?.artworkHeaders}
            playing={isPlaying}
            reduceMotion={reduceMotion}
            progress={progressRef.current}
            onDoubleTap={canLike ? handleDoubleTapLike : undefined}
            accessibilityLabel={`${mediaStyleLabels[mediaStyle]} tocando ${track?.title ?? ''}`}
          />
        ) : null}
      </View>

      <View style={styles.metaBlock}>
        <View style={styles.titleRow}>
          <View style={styles.titleMeta}>
            <Text accessibilityRole="header" numberOfLines={2} style={[styles.trackTitle, { color: palette.ink }]}>
              {track?.title ?? 'Escolha o que ouvir'}
            </Text>
            {track?.artist ? (
              track.artistId ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={`Ir para ${track.artist}`}
                  style={styles.artistLink}
                  onPress={() => nav.go({ name: 'artist', id: track.artistId!, title: track.artist })}
                >
                  <Text numberOfLines={1} style={{ color: palette.accent, fontWeight: '700', fontSize: 16 }}>
                    {track.artist}
                  </Text>
                </Pressable>
              ) : (
                <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 16 }}>{track.artist}</Text>
              )
            ) : null}
          </View>
          <FavoriteHeartButton track={track} size={46} iconSize={24} inactiveColor={palette.ink} />
        </View>

        {track ? (
          <View style={styles.badgeRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Caminho do sinal: ${signalPath.badge}. ${signalPath.label}`}
              accessibilityHint="Abre detalhes técnicos do caminho do sinal de áudio"
              onPress={onOpenSignalPath}
              style={({ pressed }) => [{ opacity: pressed ? 0.72 : 1 }]}
            >
              <GlassSurface interactive style={styles.signalPill} borderColor={palette.border}>
                <View style={[styles.signalDot, { backgroundColor: dotColor }]} />
                <Icon name="sparkles" size={12} color={dotColor} />
                <Text numberOfLines={1} style={{ color: palette.ink, fontSize: 12, fontWeight: '800', letterSpacing: 0.2 }}>
                  {signalPath.badge}
                </Text>
              </GlassSurface>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              ref={mediaButton}
              accessibilityLabel={`Mídia: ${mediaStyleLabels[preferences.mediaStyle]}${preferences.mediaStyle === 'auto' ? `, ${mediaStyleLabels[mediaStyle]}` : ''}`}
              accessibilityHint="Escolhe como a mídia aparece: capa, toca-discos, fita, CD, pendrive ou player MP3"
              onPress={onOpenMediaStyle}
              style={({ pressed }) => [{ opacity: pressed ? 0.72 : 1 }]}
            >
              <GlassSurface interactive style={styles.signalPill} borderColor={palette.border}>
                <Icon name={mediaStyle === 'cover' ? 'album' : 'vinyl'} size={13} color={palette.accent} />
                <Text style={{ color: palette.ink, fontSize: 12, fontWeight: '800' }}>
                  {mediaStyleLabels[mediaStyle]}
                </Text>
                {preferences.mediaStyle === 'auto' && track?.year ? (
                  <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '700' }}>{track.year}</Text>
                ) : null}
              </GlassSurface>
            </Pressable>
            {!showCover ? (
              <IconButton
                name="refresh"
                label={`Girar mídia 3D, vista ${pose === 0 ? 'frontal' : pose === 1 ? 'direita' : 'esquerda'}`}
                size={44}
                color={palette.ink}
                onPress={() => { hapticSelection(); setPose(pose === 0 ? 1 : pose === 1 ? -1 : 0); }}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/* ---------- Signal Path Sheet ---------- */

function SignalPathSheet({
  signalPath,
  palette,
  onClose,
  accentFallback,
}: {
  signalPath: SignalPath;
  palette: ArtworkPalette;
  onClose: () => void;
  accentFallback: string;
}) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const enter = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(enter, {
      toValue: 1,
      duration: reduce ? 0 : 210,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [enter, reduce]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  const badgeColor = tierColor(signalPath.tier, palette, accentFallback);

  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000A', opacity: enter }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Fechar caminho do sinal" style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      <View style={styles.modalHost} pointerEvents="box-none">
        <Animated.View
          style={{
            transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }],
          }}
        >
          <GlassSurface style={styles.signalSheet} borderColor={palette.border} opaqueColor={theme.surface}>
            <SafeAreaView edges={['bottom']}>
              <View style={styles.signalSheetHeader}>
                <View style={styles.shrink}>
                  <View style={styles.signalSheetTitleRow}>
                    <View style={[styles.signalDot, { backgroundColor: badgeColor }]} />
                    <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Caminho do Sinal</Text>
                  </View>
                  <Text style={{ color: badgeColor, fontWeight: '800', fontSize: 13 }}>{signalPath.label}</Text>
                </View>
                <IconButton name="close" label="Fechar" onPress={onClose} />
              </View>
              <Text style={[common.body, { color: theme.muted, paddingHorizontal: 20, paddingBottom: 14 }]}>
                {signalPath.summary}
              </Text>
              <View style={styles.signalNodes}>
                {signalPath.nodes.map((node, idx) => {
                  const nodeDot = tierColor(node.tier, palette, accentFallback);
                  const last = idx === signalPath.nodes.length - 1;
                  return (
                    <View key={node.id} style={styles.signalNodeRow}>
                      <View style={styles.signalRail}>
                        <View style={[styles.signalNodeDot, { backgroundColor: nodeDot }]} />
                        {!last ? <View style={[styles.signalLine, { backgroundColor: theme.border }]} /> : null}
                      </View>
                      <View style={styles.signalNodeBody}>
                        <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                          {node.title}
                        </Text>
                        <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700' }}>{node.detail}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </SafeAreaView>
          </GlassSurface>
        </Animated.View>
      </View>
    </View>
  );
}

/* ---------- Sleep Timer & Playback Speed Sheets ---------- */

function SleepTimerSheet({ palette, onClose }: { palette: ArtworkPalette; onClose: () => void }) {
  const theme = usePalette();
  const { sleepTimerMode, sleepTimerEndsAt, setSleepTimer } = useMedia();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  useEffect(() => {
    if (sleepTimerMode !== 'minutes') return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [sleepTimerMode]);

  const countdown = formatSleepCountdown(sleepTimerMode, sleepTimerEndsAt, now);

  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar timer de sono" style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={onClose} />
      <View style={styles.modalHost} pointerEvents="box-none">
        <GlassSurface style={styles.signalSheet} borderColor={palette.border} opaqueColor={theme.surface}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.signalSheetHeader}>
              <View style={styles.shrink}>
                <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Timer de sono</Text>
                <Text style={{ color: countdown ? theme.accent : theme.muted, fontSize: 13, fontWeight: '700' }}>
                  {countdown ? `Ativo · ${countdown}` : 'Pausa a música com redução suave de volume'}
                </Text>
              </View>
              <IconButton name="close" label="Fechar" onPress={onClose} />
            </View>
            <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 6 }}>
              {SLEEP_OPTIONS.map((option) => {
                const selected =
                  (option.value === null && sleepTimerMode === 'off') ||
                  (option.value === 'endOfTrack' && sleepTimerMode === 'endOfTrack');
                return (
                  <Pressable
                    key={option.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      hapticSelection();
                      setSleepTimer(option.value);
                      onClose();
                    }}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      {
                        backgroundColor: selected ? theme.accentSoft : theme.elevated,
                        borderColor: selected ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Icon name="moon" size={18} color={selected ? theme.accent : theme.muted} />
                    <Text style={{ color: selected ? theme.accent : theme.ink, fontWeight: '700', fontSize: 15, flex: 1 }}>
                      {option.label}
                    </Text>
                    {selected ? <Icon name="check" size={18} color={theme.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </SafeAreaView>
        </GlassSurface>
      </View>
    </View>
  );
}

function MediaStyleSheet({ palette, onClose }: { palette: ArtworkPalette; onClose: () => void }) {
  const theme = usePalette();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const title = useRef<ComponentRef<typeof Text>>(null);

  const focusTitle = () => {
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => {
      if (enabled && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    }, () => {});
  };
  const { preferences, updatePreferences } = useDiscoteca();
  const { track } = useMedia();
  const era = resolveMediaStyle('auto', track?.year);

  const describe = (style: MediaStyle) => style === 'auto'
    ? (track?.year ? `${mediaStyleLabels[era]} para ${track.year}` : 'Segue o ano de cada música')
    : style === 'sleeve' ? 'Disco saindo da capa' : undefined;

  return (
    <Modal
      transparent
      presentationStyle="overFullScreen"
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onShow={focusTitle}
    >
      <Pressable
        accessible={false}
        importantForAccessibility="no"
        style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]}
        onPress={onClose}
      />
      <View style={styles.modalHost} pointerEvents="box-none" accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <GlassSurface
          style={[styles.signalSheet, { maxHeight: height - insets.top - 8 }]}
          borderColor={palette.border}
          opaqueColor={theme.surface}
        >
          <View style={[styles.modalBody, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
            <View style={styles.signalSheetHeader}>
              <Text ref={title} accessibilityRole="header" style={[styles.shrink, common.heading, { color: theme.ink }]}>Mídia</Text>
              <IconButton name="close" label="Fechar mídia" onPress={onClose} />
            </View>
            <ScrollView style={styles.modalBody} keyboardShouldPersistTaps="handled">
              <Text style={[styles.mediaDescription, { color: theme.muted }]}>Pela época usa o ano da faixa para escolher a mídia.</Text>
              <View style={styles.speedGrid}>
              {mediaStyles.map((style) => {
                const selected = preferences.mediaStyle === style;
                const detail = describe(style);
                return (
                  <Pressable
                    key={style}
                    accessibilityRole="radio"
                    accessibilityLabel={detail ? `${mediaStyleLabels[style]}, ${detail}` : mediaStyleLabels[style]}
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      hapticSelection();
                      updatePreferences({ mediaStyle: style });
                      onClose();
                    }}
                    style={({ pressed }) => [
                      styles.speedChip,
                      styles.mediaChip,
                      {
                        backgroundColor: selected ? alpha(palette.accent, 0.2) : theme.elevated,
                        borderColor: selected ? palette.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={{ color: selected ? palette.accent : theme.ink, fontWeight: '800', fontSize: 15 }}>
                      {mediaStyleLabels[style]}
                    </Text>
                    {detail ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 11, fontWeight: '600' }}>{detail}</Text> : null}
                  </Pressable>
                );
              })}
              </View>
            </ScrollView>
          </View>
        </GlassSurface>
      </View>
    </Modal>
  );
}

function PlaybackSpeedSheet({ palette, onClose }: { palette: ArtworkPalette; onClose: () => void }) {
  const theme = usePalette();
  const { playbackRate, setPlaybackRate } = useMedia();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar velocidade" style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={onClose} />
      <View style={styles.modalHost} pointerEvents="box-none">
        <GlassSurface style={styles.signalSheet} borderColor={palette.border} opaqueColor={theme.surface}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.signalSheetHeader}>
              <View style={styles.shrink}>
                <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Velocidade de reprodução</Text>
                <Text style={{ color: theme.muted, fontSize: 13 }}>Atual: {playbackRate}x</Text>
              </View>
              <IconButton name="close" label="Fechar" onPress={onClose} />
            </View>
            <View style={styles.speedGrid}>
              {PLAYBACK_RATES.map((rate) => {
                const selected = Math.abs(playbackRate - rate) < 0.01;
                return (
                  <Pressable
                    key={rate}
                    accessibilityRole="radio"
                    accessibilityLabel={`${rate}x`}
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      hapticSelection();
                      setPlaybackRate(rate);
                      onClose();
                    }}
                    style={({ pressed }) => [
                      styles.speedChip,
                      {
                        backgroundColor: selected ? theme.accent : theme.elevated,
                        borderColor: selected ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={{ color: selected ? theme.accentInk : theme.ink, fontWeight: '800', fontSize: 15 }}>
                      {rate === 1 ? '1.0x' : `${rate}x`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </SafeAreaView>
        </GlassSurface>
      </View>
    </View>
  );
}

/* ---------- Transport Controls ---------- */

const Controls = memo(function Controls({
  width,
  wide,
  compact,
  palette,
  onOpenSleep,
  onOpenSpeed,
  onOpenEqualizer,
}: {
  width: number;
  wide?: boolean;
  compact?: boolean;
  palette: ArtworkPalette;
  onOpenSleep: () => void;
  onOpenSpeed: () => void;
  onOpenEqualizer: () => void;
}) {
  const theme = usePalette();
  const media = useMedia();
  const { track, duration, position, isLoading, isPlaying, queue, queueIndex, shuffle, repeat, playbackRate, sleepTimerMode, sleepTimerEndsAt } = media;
  const eqOn = useDiscoteca().preferences.equalizer.enabled;
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<number>();
  const [now, setNow] = useState(Date.now());
  const seekWidth = useRef(0);
  useEffect(() => { setScrub(null); setHover(undefined); }, [track?.id]);

  useEffect(() => {
    if (sleepTimerMode !== 'minutes') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sleepTimerMode]);

  const sleepLabel = formatSleepCountdown(sleepTimerMode, sleepTimerEndsAt, now);

  const download = track ? media.downloads[track.id] : undefined;
  const seekable = duration > 0 && track?.kind !== 'radio' && !isLoading;
  const viewPosition = Math.min(duration || 0, scrub ?? position ?? 0);
  const song = track?.kind === 'song' || track?.kind === undefined;
  const podcast = track?.kind === 'podcast';
  const live = track?.kind === 'radio';
  const downloadable = !!track && (!!track.download || !!download) && !live;
  const busy = download?.status === 'queued' || download?.status === 'downloading';
  const playIcon = isPlaying ? 'pause' : media.error ? 'refresh' : 'play';

  const canNext = Boolean(
    track && (queueIndex + 1 < queue.length || repeat === 'all' || (repeat === 'one' && queue.length === 1)),
  );
  const canPrevious = Boolean(track && (queueIndex > 0 || repeat === 'all' || position > 3));

  function toggleDownload(selected: MediaTrack) {
    hapticLight();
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
          <View
            style={styles.seekArea}
            onLayout={event => { seekWidth.current = event.nativeEvent.layout.width; }}
            onPointerMove={event => {
              const { pointerType, offsetX } = event.nativeEvent;
              if (seekable && pointerType === 'mouse' && seekWidth.current > 20) {
                setHover(Math.max(0, Math.min(1, (offsetX - 10) / (seekWidth.current - 20))));
              }
            }}
            onPointerLeave={() => setHover(undefined)}
          >
            {seekable ? (
              <ProgressWave
                progress={viewPosition / duration}
                playing={isPlaying && scrub === null}
                zoom={scrub !== null ? viewPosition / duration : hover}
              />
            ) : null}
            <Slider
              accessibilityLabel="Posição da reprodução"
              accessibilityHint="Ajuste para avançar ou voltar na faixa"
              value={viewPosition}
              minimumValue={0}
              maximumValue={Math.max(duration, 1)}
              tapToSeek
              thumbSize={12}
              minimumTrackTintColor={seekable ? 'transparent' : palette.accent}
              maximumTrackTintColor={seekable ? 'transparent' : palette.border}
              thumbTintColor={palette.accent}
              disabled={!seekable}
              onSlidingStart={setScrub}
              onValueChange={setScrub}
              onSlidingComplete={seconds => { setScrub(null); hapticSelection(); void media.seek(seconds); }}
              style={styles.slider}
            />
          </View>
          <View style={styles.timelineLabels}>
            <Text style={[styles.time, { color: palette.muted }]}>
              {formatTime(seekable && hover !== undefined && scrub === null ? hover * duration : viewPosition)}
            </Text>
            <Text style={[styles.time, { color: palette.muted }]}>{formatTime(duration)}</Text>
          </View>
        </View>
      ) : null}
      {live ? <LiveWave playing={isPlaying && !isLoading} /> : null}

      <View style={styles.transport}>
        {song || podcast ? (
          <IconButton
            name="shuffle"
            label={shuffle ? 'Desativar aleatório' : 'Ativar aleatório'}
            active={shuffle}
            disabled={queue.length < 2}
            color={shuffle ? palette.accent : palette.ink}
            onPress={() => { hapticSelection(); media.setShuffle(!shuffle); }}
          />
        ) : <View style={styles.slot} />}

        {podcast ? (
          <IconButton
            name="replay"
            label="Voltar 5 segundos"
            disabled={!seekable}
            color={palette.ink}
            onPress={() => { hapticLight(); void media.seek(Math.max(0, position - 5)); }}
          />
        ) : (
          <IconButton
            name="backward"
            label="Faixa anterior"
            disabled={!canPrevious}
            color={palette.ink}
            onPress={() => { hapticLight(); void media.previous(); }}
          />
        )}

        <View style={styles.playSlot}>
          {isLoading ? (
            <View style={[styles.playButton, { backgroundColor: palette.accent }]} accessibilityRole="progressbar" accessibilityLabel="Carregando áudio">
              <ActivityIndicator color={palette.accentInk} />
            </View>
          ) : (
            <IconButton
              name={playIcon}
              label={isPlaying ? 'Pausar' : media.error ? 'Tentar reproduzir novamente' : 'Reproduzir'}
              prominent
              size={64}
              disabled={!track}
              onPress={() => { hapticLight(); void media.toggle(); }}
            />
          )}
        </View>

        {podcast ? (
          <IconButton
            name="advance"
            label="Avançar 5 segundos"
            disabled={!seekable}
            color={palette.ink}
            onPress={() => { hapticLight(); void media.seek(Math.min(duration, position + 5)); }}
          />
        ) : (
          <IconButton
            name="forward"
            label="Próxima faixa"
            disabled={!canNext}
            color={palette.ink}
            onPress={() => { hapticLight(); void media.next(); }}
          />
        )}

        {song ? (
          <IconButton
            name={repeat === 'one' ? 'repeatOne' : 'repeat'}
            label={repeat === 'off' ? 'Ativar repetição' : repeat === 'all' ? 'Repetir faixa atual' : 'Desativar repetição'}
            active={repeat !== 'off'}
            color={repeat !== 'off' ? palette.accent : palette.ink}
            onPress={() => {
              hapticSelection();
              media.setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off');
            }}
          />
        ) : <View style={styles.slot} />}
      </View>

      {wide ? (
        <View style={styles.volume}>
          <Icon name="speaker" color={palette.muted} size={18} />
          <Slider
            accessibilityLabel="Volume do player"
            minimumValue={0}
            maximumValue={1}
            value={media.volume}
            minimumTrackTintColor={palette.accent}
            maximumTrackTintColor={palette.border}
            thumbTintColor={palette.accent}
            onValueChange={media.setVolume}
            style={{ height: 36, flex: 1 }}
          />
        </View>
      ) : null}

      {/* Extra controls row: Sleep timer, Speed, Download */}
      {track ? (
        <View style={styles.utilityRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sleepLabel ? `Timer de sono: ${sleepLabel}` : 'Timer de sono'}
            onPress={onOpenSleep}
            style={({ pressed }) => [
              styles.utilPill,
              sleepLabel && { backgroundColor: palette.accentSoft },
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Icon name="moon" size={14} color={sleepLabel ? palette.accent : palette.muted} />
            <Text style={{ color: sleepLabel ? palette.accent : palette.muted, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {sleepLabel ?? 'Sono'}
            </Text>
          </Pressable>

          {!live ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Velocidade de reprodução ${playbackRate}x`}
              onPress={onOpenSpeed}
              style={({ pressed }) => [
                styles.utilPill,
                playbackRate !== 1 && { backgroundColor: palette.accentSoft },
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Icon name="speed" size={14} color={playbackRate !== 1 ? palette.accent : palette.muted} />
              <Text style={{ color: playbackRate !== 1 ? palette.accent : palette.muted, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                {playbackRate === 1 ? '1.0x' : `${playbackRate}x`}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={eqOn ? 'Equalizador ligado' : 'Equalizador'}
            onPress={onOpenEqualizer}
            style={({ pressed }) => [styles.utilPill, eqOn && { backgroundColor: palette.accentSoft }, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Icon name="sound" size={14} color={eqOn ? palette.accent : palette.muted} />
            <Text style={{ color: eqOn ? palette.accent : palette.muted, fontSize: 12, fontWeight: '700' }}>EQ</Text>
          </Pressable>

          {downloadable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={download?.status === 'ready' ? 'Remover download' : busy ? 'Cancelar download' : 'Baixar para ouvir offline'}
              onPress={() => toggleDownload(track)}
              style={({ pressed }) => [
                styles.utilPill,
                download?.status === 'ready' && { backgroundColor: palette.accentSoft },
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Icon
                name={download?.status === 'ready' ? 'downloaded' : busy ? 'stop' : 'download'}
                size={14}
                color={download?.status === 'ready' ? palette.accent : palette.muted}
              />
              <Text style={{ color: download?.status === 'ready' ? palette.accent : palette.muted, fontSize: 12, fontWeight: '700' }}>
                {download?.status === 'ready' ? 'Offline' : busy ? 'Cancelar' : 'Baixar'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {isLoading ? <Text accessibilityLiveRegion="polite" style={[styles.status, { color: palette.muted }]}>Carregando áudio…</Text> : null}
      {download?.status === 'downloading' ? (
        <Text accessibilityLiveRegion="polite" style={[styles.status, { color: palette.muted }]}>
          {download.progress === null ? 'Baixando faixa…' : `Baixando faixa · ${Math.round(download.progress * 100)}%`}
        </Text>
      ) : null}
      {media.error || download?.error
        ? <Text selectable accessibilityLiveRegion="polite" style={[styles.status, { color: theme.danger }]}>{media.error ?? download?.error}</Text> : null}
    </View>
  );
});

/* ---------- Lyrics Pane (Multi-source + Translation A文 + Lyric Share Card + Offset Controls) ---------- */

function sourceBadgeLabel(source: 'library' | 'lrclib' | 'offline'): string {
  if (source === 'lrclib') return 'LRCLIB';
  if (source === 'offline') return 'Offline';
  return 'Biblioteca';
}

function Lyrics({ palette }: { palette: ArtworkPalette }) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const actions = useActions();
  const { track, position, seek } = useMedia();
  const { resolveTrackLyrics, translateTrackLyrics, getLyricOffset, setLyricOffset } = useDiscoteca();
  const [result, setResult] = useState<ResolvedLyricsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [forceNext, setForceNext] = useState(false);
  const [follow, setFollow] = useState(true);

  const [translateModalOpen, setTranslateModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [translationLang, setTranslationLang] = useState<string | null>(null);
  const [translatedLines, setTranslatedLines] = useState<string[] | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translationNote, setTranslationNote] = useState<string | null>(null);

  const trackId = track?.id;
  const song = Boolean(track && (track.kind === undefined || track.kind === 'song'));
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<number, number>>({});
  const trackRef = useRef(track);
  trackRef.current = track;

  const manualOffsetMs = getLyricOffset(trackId);
  const lyricsPayload = result?.status === 'found' ? result.lyrics : undefined;
  const lyricsSource = result?.status === 'found' ? result.source : undefined;
  const lyricsVariants = result?.status === 'found' ? result.variants : undefined;
  const lines = useMemo(() => getLyricsLines(lyricsPayload, manualOffsetMs), [lyricsPayload, manualOffsetMs]);
  const timed = song && lines.some((line) => line.time !== null);
  const activeLine = timed ? getActiveLyricIndex(lines, position) : -1;

  // Immediately clear loaded lyrics, translation, line y-offsets, scroll position and follow state on track change.
  useEffect(() => {
    offsets.current = {};
    setFollow(true);
    setResult(null);
    setTranslationLang(null);
    setTranslatedLines(null);
    setTranslationNote(null);
    setTranslating(false);
    setShareModalOpen(false);
    setTranslateModalOpen(false);
    scroll.current?.scrollTo({ y: 0, animated: false });

    const currentTrack = trackRef.current;
    if (!trackId || !currentTrack || !song) {
      setLoading(false);
      return;
    }

    let mounted = true;
    const forceRefresh = forceNext;
    setForceNext(false);
    setLoading(true);

    void resolveTrackLyrics(currentTrack, { forceRefresh }).then(
      (resolved) => {
        if (!mounted) return;
        setResult(resolved);
        setLoading(false);
      },
      () => {
        if (!mounted) return;
        setResult({ status: 'error', error: 'Não foi possível buscar a letra. Confira a conexão e tente novamente.' });
        setLoading(false);
      },
    );

    return () => { mounted = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- forceNext is consumed per attempt
  }, [attempt, resolveTrackLyrics, song, trackId]);

  useEffect(() => {
    const y = offsets.current[activeLine];
    if (follow && activeLine >= 0 && y !== undefined) {
      scroll.current?.scrollTo({ y: Math.max(0, y - 56), animated: !reduce });
    }
  }, [activeLine, follow, reduce]);

  const handleRefresh = useCallback(() => {
    hapticLight();
    setForceNext(true);
    setAttempt((value) => value + 1);
  }, []);

  const handleSelectTranslation = useCallback(async (langCode: string | null) => {
    setTranslateModalOpen(false);
    if (!langCode) {
      setTranslationLang(null);
      setTranslatedLines(null);
      setTranslationNote(null);
      return;
    }
    if (!track || !lines.length) return;
    setTranslationLang(langCode);
    setTranslating(true);
    setTranslationNote(null);
    const currentId = track.id;
    try {
      const response = await translateTrackLyrics({
        songId: track.mediaId ?? track.id,
        lines,
        targetLang: langCode,
        variants: lyricsVariants,
        manualOffsetMs,
      });
      if (trackRef.current?.id !== currentId) return;
      if (response.status === 'translated') {
        setTranslatedLines(response.lines);
        setTranslationNote(response.source === 'opensubsonic' ? 'Tradução da biblioteca' : 'Traduzido via Ollama');
      } else if (response.status === 'unavailable') {
        setTranslatedLines(null);
        setTranslationLang(null);
        setTranslationNote(response.message);
        actions.notify('Tradução indisponível');
      } else {
        setTranslatedLines(null);
        setTranslationLang(null);
        setTranslationNote(response.error);
        actions.notify('Erro na tradução');
      }
    } finally {
      if (trackRef.current?.id === currentId) setTranslating(false);
    }
  }, [actions, lines, lyricsVariants, manualOffsetMs, track, translateTrackLyrics]);

  const nudgeOffset = useCallback((deltaMs: number) => {
    if (!trackId) return;
    hapticSelection();
    setLyricOffset(trackId, manualOffsetMs + deltaMs);
  }, [manualOffsetMs, setLyricOffset, trackId]);

  const resetOffset = useCallback(() => {
    if (!trackId || manualOffsetMs === 0) return;
    hapticSelection();
    setLyricOffset(trackId, 0);
  }, [manualOffsetMs, setLyricOffset, trackId]);

  return (
    <View style={styles.fill}>
      <View style={styles.paneHeader}>
        <View style={styles.shrink}>
          <View style={styles.lyricTitleRow}>
            <Text accessibilityRole="header" style={[common.heading, { color: palette.ink }]}>Letras</Text>
            {lyricsSource ? (
              <View style={[styles.sourceBadge, { backgroundColor: palette.accentSoft, borderColor: palette.border }]}>
                <Text style={{ color: palette.accent, fontSize: 11, fontWeight: '800' }}>{sourceBadgeLabel(lyricsSource)}</Text>
              </View>
            ) : null}
          </View>
          {lines.length > 0 ? (
            <Text style={{ color: palette.muted, fontSize: 12 }}>
              {timed ? 'Toque em um verso para pular' : 'Letra sem sincronização'}
            </Text>
          ) : null}
        </View>
        <View style={styles.lyricHeaderActions}>
          {timed && !follow ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { hapticSelection(); setFollow(true); }}
              style={[styles.followButton, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={{ color: palette.accent, fontWeight: '800', fontSize: 12 }}>Acompanhar</Text>
            </Pressable>
          ) : null}
          {lines.length > 0 ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Traduções da letra"
                onPress={() => { hapticSelection(); setTranslateModalOpen(true); }}
                style={({ pressed }) => [
                  styles.translateBtn,
                  {
                    backgroundColor: translationLang ? palette.accent : palette.accentSoft,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                {translating ? (
                  <ActivityIndicator size="small" color={translationLang ? palette.accentInk : palette.accent} />
                ) : (
                  <Text style={{ color: translationLang ? palette.accentInk : palette.accent, fontWeight: '800', fontSize: 13 }}>
                    A文
                  </Text>
                )}
              </Pressable>
              <IconButton
                name="share"
                label="Compartilhar trecho da letra"
                onPress={() => { hapticSelection(); setShareModalOpen(true); }}
                size={38}
                color={palette.ink}
              />
            </>
          ) : null}
          {track && song ? (
            <IconButton name="refresh" label="Recarregar letra" onPress={handleRefresh} size={38} color={palette.ink} />
          ) : null}
        </View>
      </View>

      {translationNote ? (
        <View style={[styles.translationBanner, { backgroundColor: palette.accentSoft, borderColor: palette.border }]}>
          <Text style={{ color: palette.ink, fontSize: 12, flex: 1 }}>{translationNote}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Fechar aviso" onPress={() => setTranslationNote(null)}>
            <Icon name="close" size={14} color={palette.muted} />
          </Pressable>
        </View>
      ) : null}

      {timed ? (
        <View style={styles.offsetBar}>
          <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '700' }}>Sincronia</Text>
          <View style={styles.offsetControls}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Adiantar letra em meio segundo"
              onPress={() => nudgeOffset(-500)}
              style={({ pressed }) => [styles.offsetBtn, { backgroundColor: palette.accentSoft, opacity: pressed ? 0.68 : 1 }]}
            >
              <Text style={{ color: palette.ink, fontWeight: '800', fontSize: 12 }}>-0,5s</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ajuste atual ${formatOffsetSeconds(manualOffsetMs)}. Toque para zerar`}
              onPress={resetOffset}
              style={({ pressed }) => [styles.offsetValue, { borderColor: palette.border, opacity: pressed ? 0.7 : 1 }]}
            >
              <Text style={{ color: manualOffsetMs === 0 ? palette.muted : palette.accent, fontWeight: '800', fontSize: 12, fontVariant: ['tabular-nums'] }}>
                {formatOffsetSeconds(manualOffsetMs)}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Atrasar letra em meio segundo"
              onPress={() => nudgeOffset(500)}
              style={({ pressed }) => [styles.offsetBtn, { backgroundColor: palette.accentSoft, opacity: pressed ? 0.68 : 1 }]}
            >
              <Text style={{ color: palette.ink, fontWeight: '800', fontSize: 12 }}>+0,5s</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {lines.length > 0 ? (
        <ScrollView
          ref={scroll}
          onScrollBeginDrag={() => setFollow(false)}
          contentContainerStyle={styles.lyricList}
          showsVerticalScrollIndicator={false}
        >
          {lines.map((line, index) => {
            const selected = index === activeLine;
            const distance = activeLine >= 0 ? Math.abs(index - activeLine) : 0;
            const progressiveOpacity = !timed || !follow || activeLine < 0
              ? (selected ? 1 : 0.84)
              : selected
                ? 1
                : distance === 1
                  ? 0.64
                  : distance === 2
                    ? 0.44
                    : 0.30;
            const progressiveScale = reduce || !timed || !follow || activeLine < 0
              ? 1
              : selected
                ? 1.02
                : distance === 1
                  ? 0.98
                  : 0.95;
            const translated = translatedLines?.[index]?.trim();

            return (
              <Pressable
                key={`${trackId ?? 'none'}-${index}`}
                disabled={!timed || line.time === null}
                onPress={() => {
                  if (line.time !== null) {
                    hapticSelection();
                    setFollow(true);
                    void seek(line.time);
                  }
                }}
                onLayout={({ nativeEvent }) => {
                  offsets.current[index] = nativeEvent.layout.y;
                  if (index === activeLine && follow) {
                    scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 56), animated: false });
                  }
                }}
                accessibilityRole={timed && line.time !== null ? 'button' : undefined}
                accessibilityState={{ selected: selected || undefined }}
                accessibilityHint={timed && line.time !== null ? `Ir para ${formatTime(line.time)}` : undefined}
                style={[
                  styles.lyric,
                  selected && { backgroundColor: palette.accentSoft },
                ]}
              >
                <Text
                  style={{
                    color: selected ? palette.ink : palette.muted,
                    fontWeight: selected ? '800' : '600',
                    fontSize: selected ? 24 : 21,
                    lineHeight: selected ? 32 : 29,
                    opacity: progressiveOpacity,
                    transform: [{ scale: progressiveScale }],
                  }}
                >
                  {line.text}
                </Text>
                {translated ? (
                  <Text
                    style={{
                      color: palette.accent,
                      fontSize: selected ? 15 : 14,
                      lineHeight: 20,
                      fontWeight: '600',
                      marginTop: 4,
                      opacity: Math.max(0.45, progressiveOpacity * 0.9),
                    }}
                  >
                    {translated}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.message}>
          {loading ? <ActivityIndicator color={palette.accent} /> : <Icon name="lyrics" size={32} color={palette.accent} />}
          <Text style={{ color: palette.muted, textAlign: 'center', fontSize: 15, lineHeight: 22 }} accessibilityLiveRegion="polite">
            {!track
              ? 'Reproduza uma faixa para ver a letra.'
              : loading
                ? 'Buscando letra na biblioteca e no LRCLIB…'
                : result?.status === 'error'
                  ? result.error
                  : 'Não há letra disponível para este áudio.'}
          </Text>
          {!loading && (result?.status === 'error' || result?.status === 'not_found') ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleRefresh}
              style={[styles.retryButton, { backgroundColor: theme.elevated, borderColor: palette.border }]}
            >
              <Icon name="refresh" size={16} color={theme.ink} />
              <Text style={{ color: theme.ink, fontWeight: '800' }}>Tentar novamente</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* Translations modal */}
      {translateModalOpen ? (
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={() => setTranslateModalOpen(false)} />
          <View style={styles.modalHost} pointerEvents="box-none">
            <GlassSurface style={styles.signalSheet} borderColor={palette.border} opaqueColor={theme.surface}>
              <SafeAreaView edges={['bottom']}>
                <View style={styles.signalSheetHeader}>
                  <View style={styles.shrink}>
                    <Text accessibilityRole="header" style={[common.heading, { color: theme.ink }]}>Traduções</Text>
                    <Text style={{ color: theme.muted, fontSize: 12 }}>
                      Usa variantes da biblioteca ou Ollama (Ajustes › Avançado)
                    </Text>
                  </View>
                  <IconButton name="close" label="Fechar traduções" onPress={() => setTranslateModalOpen(false)} />
                </View>
                <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 6 }}>
                  {translationLang ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleSelectTranslation(null)}
                      style={({ pressed }) => [
                        styles.choiceRow,
                        { backgroundColor: theme.elevated, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                      ]}
                    >
                      <Icon name="close" size={16} color={theme.muted} />
                      <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 15, flex: 1 }}>Mostrar apenas original</Text>
                    </Pressable>
                  ) : null}
                  {TRANSLATION_CHOICES.map((choice) => {
                    const selected = translationLang === choice.code;
                    return (
                      <Pressable
                        key={choice.code}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        onPress={() => void handleSelectTranslation(choice.code)}
                        style={({ pressed }) => [
                          styles.choiceRow,
                          {
                            backgroundColor: selected ? theme.accentSoft : theme.elevated,
                            borderColor: selected ? theme.accent : theme.border,
                            opacity: pressed ? 0.72 : 1,
                          },
                        ]}
                      >
                        <Icon name="translate" size={17} color={selected ? theme.accent : theme.muted} />
                        <Text style={{ color: selected ? theme.accent : theme.ink, fontWeight: '700', fontSize: 15, flex: 1 }}>
                          {choice.label}
                        </Text>
                        {selected ? <Icon name="check" size={17} color={theme.accent} /> : null}
                      </Pressable>
                    );
                  })}
                </View>
              </SafeAreaView>
            </GlassSurface>
          </View>
        </View>
      ) : null}

      {/* Share lyric card modal */}
      {track && shareModalOpen ? (
        <LyricShareCardModal
          visible={shareModalOpen}
          track={track}
          lines={lines}
          translatedLines={translatedLines}
          initialIndex={activeLine >= 0 ? activeLine : 0}
          palette={palette}
          onClose={() => setShareModalOpen(false)}
        />
      ) : null}
    </View>
  );
}

/* ---------- Queue ("A seguir"): Autoplay ∞ toggle, History expandable section, reorder & remove ---------- */

type QueueRow =
  | { type: 'historyHeader'; id: string; count: number }
  | { type: 'historyItem'; id: string; track: MediaTrack }
  | { type: 'title'; id: string; label: string; detail?: string; clearable?: boolean; showAutoplay?: boolean }
  | { type: 'current'; id: string; entryId: string }
  | { type: 'upcoming'; id: string; entryId: string; index: number };

function Queue({ palette }: { palette: ArtworkPalette }) {
  const theme = usePalette();
  const actions = useActions();
  const { isStarred, annotationVersion } = useDiscoteca();
  const {
    queueEntries, queueIndex, history, autoplayEnabled, setAutoplayEnabled, clearHistory,
    play, jumpTo, moveUpcoming, removeUpcoming, clearUpcoming, isPlaying,
  } = useMedia();
  const [historyOpen, setHistoryOpen] = useState(false);

  const reversedHistory = useMemo(() => [...history].reverse(), [history]);

  const rows = useMemo<QueueRow[]>(() => {
    const list: QueueRow[] = [];
    if (reversedHistory.length > 0) {
      list.push({ type: 'historyHeader', id: 't-history', count: reversedHistory.length });
      if (historyOpen) {
        reversedHistory.forEach((entry, idx) => {
          list.push({ type: 'historyItem', id: `hist-${idx}-${entry.entryId}`, track: entry.track });
        });
      }
    }
    const current = queueIndex >= 0 ? queueEntries[queueIndex] : undefined;
    if (current) {
      list.push(
        { type: 'title', id: 't-now', label: 'Tocando agora' },
        { type: 'current', id: `cur-${current.entryId}`, entryId: current.entryId },
      );
    }
    const upcoming = Math.max(0, queueEntries.length - queueIndex - 1);
    if (current || upcoming > 0) {
      list.push({
        type: 'title',
        id: 't-next',
        label: 'A seguir',
        detail: upcoming > 0 ? `${upcoming} ${upcoming === 1 ? 'faixa' : 'faixas'}` : autoplayEnabled ? 'Autoplay ativo' : undefined,
        clearable: upcoming > 0,
        showAutoplay: true,
      });
      for (let index = queueIndex + 1; index < queueEntries.length; index++) {
        const entry = queueEntries[index];
        list.push({ type: 'upcoming', id: entry.entryId, entryId: entry.entryId, index });
      }
    }
    return list;
  }, [autoplayEnabled, historyOpen, queueEntries, queueIndex, reversedHistory]);

  const handleClear = useCallback(() => {
    hapticMedium();
    clearUpcoming();
    actions.notify('Fila "A seguir" limpa');
  }, [actions, clearUpcoming]);

  const handleClearHistory = useCallback(() => {
    hapticMedium();
    clearHistory();
    setHistoryOpen(false);
    actions.notify('Histórico limpo');
  }, [actions, clearHistory]);

  return (
    <FlatList
      data={rows}
      keyExtractor={row => row.id}
      extraData={{ annotationVersion, historyOpen, autoplayEnabled }}
      contentContainerStyle={{ paddingBottom: 16 }}
      ListEmptyComponent={<Text style={[common.body, { color: palette.muted, padding: 16 }]}>A fila está vazia.</Text>}
      renderItem={({ item }) => {
        if (item.type === 'historyHeader') {
          return (
            <View style={styles.queueTitle}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: historyOpen }}
                onPress={() => { hapticSelection(); setHistoryOpen((v) => !v); }}
                style={styles.historyToggle}
              >
                <Icon name="history" size={17} color={palette.accent} />
                <Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Histórico</Text>
                <Text style={{ color: palette.muted, fontSize: 13 }}>({item.count})</Text>
                <Icon name={historyOpen ? 'collapse' : 'more'} size={14} color={palette.muted} />
              </Pressable>
              {historyOpen ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Limpar histórico"
                  onPress={handleClearHistory}
                  style={({ pressed }) => [styles.clearButton, { backgroundColor: palette.accentSoft, opacity: pressed ? 0.7 : 1 }]}
                >
                  <Text style={{ color: palette.accent, fontWeight: '800', fontSize: 12 }}>Limpar</Text>
                </Pressable>
              ) : null}
            </View>
          );
        }
        if (item.type === 'historyItem') {
          const track = item.track;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Tocar novamente ${track.title}`}
              onPress={() => { hapticLight(); void play(track, [track]); }}
              style={({ pressed }) => [styles.queueRow, { opacity: pressed ? 0.65 : 0.86, gap: 12, paddingRight: 16 }]}
            >
              <TrackCover track={track} size={40} />
              <View style={styles.shrink}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.ink, fontSize: 14 }]}>{track.title}</Text>
                {track.artist ? <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 12 }}>{track.artist}</Text> : null}
              </View>
              <Icon name="play" size={15} color={palette.muted} />
            </Pressable>
          );
        }
        if (item.type === 'title') {
          return (
            <View style={styles.queueTitle}>
              <View style={styles.queueTitleLeft}>
                <Text accessibilityRole="header" style={[common.heading, { color: palette.ink }]}>{item.label}</Text>
                {item.detail ? <Text style={{ color: palette.muted, fontSize: 13 }}>{item.detail}</Text> : null}
              </View>
              <View style={styles.queueTitleActions}>
                {item.showAutoplay ? (
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityLabel={autoplayEnabled ? 'Desativar Autoplay infinito' : 'Ativar Autoplay infinito'}
                    accessibilityState={{ checked: autoplayEnabled }}
                    onPress={() => {
                      hapticSelection();
                      setAutoplayEnabled(!autoplayEnabled);
                      actions.notify(!autoplayEnabled ? 'Autoplay ∞ ativado' : 'Autoplay ∞ desativado');
                    }}
                    style={({ pressed }) => [
                      styles.autoplayBtn,
                      {
                        backgroundColor: autoplayEnabled ? palette.accent : palette.accentSoft,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Icon name="infinity" size={15} color={autoplayEnabled ? palette.accentInk : palette.accent} />
                    <Text style={{ color: autoplayEnabled ? palette.accentInk : palette.accent, fontWeight: '800', fontSize: 12 }}>
                      Autoplay
                    </Text>
                  </Pressable>
                ) : null}
                {item.clearable ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Limpar próximas faixas da fila"
                    onPress={handleClear}
                    style={({ pressed }) => [styles.clearButton, { backgroundColor: palette.accentSoft, opacity: pressed ? 0.7 : 1 }]}
                  >
                    <Icon name="clear" size={14} color={palette.accent} />
                    <Text style={{ color: palette.accent, fontWeight: '800', fontSize: 12 }}>Limpar</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        }
        if (item.type === 'current') {
          const entry = queueEntries[queueIndex];
          if (!entry) return null;
          const track = entry.track;
          const starred = isStarred(track);
          return (
            <View style={[styles.queueRow, { backgroundColor: palette.accentSoft, gap: 12, paddingRight: 16 }]}>
              <TrackCover track={track} size={44} />
              <View style={styles.shrink}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.accent }]}>{track.title}</Text>
                {track.artist ? <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 12 }}>{track.artist}</Text> : null}
              </View>
              {starred ? <Icon name="heartFill" size={14} color={theme.coral} /> : null}
              <Icon name={isPlaying ? 'sound' : 'play'} color={palette.accent} size={18} />
            </View>
          );
        }
        const entry = queueEntries[item.index];
        if (!entry) return null;
        const track = entry.track;
        const starred = isStarred(track);
        const first = item.index === queueIndex + 1;
        const last = item.index === queueEntries.length - 1;
        return (
          <View style={styles.queueRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Tocar ${track.title} agora`}
              onPress={() => { hapticLight(); jumpTo(item.index); }}
              style={({ pressed }) => [styles.queueMain, { opacity: pressed ? 0.65 : 1 }]}
            >
              <TrackCover track={track} size={44} />
              <View style={styles.shrink}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.ink }]}>{track.title}</Text>
                <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 12 }}>
                  {[track.artist, entry.isAutoplay ? '∞ Autoplay' : undefined].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {starred ? <Icon name="heartFill" size={14} color={theme.coral} /> : null}
            </Pressable>
            <IconButton
              name="up"
              label={`Mover ${track.title} para cima`}
              disabled={first}
              color={palette.ink}
              size={38}
              onPress={() => { hapticSelection(); moveUpcoming(item.index, item.index - 1); }}
            />
            <IconButton
              name="down"
              label={`Mover ${track.title} para baixo`}
              disabled={last}
              color={palette.ink}
              size={38}
              onPress={() => { hapticSelection(); moveUpcoming(item.index, item.index + 1); }}
            />
            <IconButton
              name="close"
              label={`Remover ${track.title} da fila`}
              color={palette.muted}
              size={38}
              onPress={() => { hapticLight(); removeUpcoming(item.index); }}
            />
          </View>
        );
      }}
    />
  );
}

/* ---------- Credits Pane (Quality + Signal Path shortcut + Contributors/Composer/Genres/Album) ---------- */

const metadataNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function Credits({
  palette,
  signalPath,
  onOpenSignalPath,
}: {
  palette: ArtworkPalette;
  signalPath: SignalPath;
  onOpenSignalPath: () => void;
}) {
  const theme = usePalette();
  const nav = useNav();
  const { track } = useMediaLibrary();

  const contributorGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const contributor of track?.contributors ?? []) {
      const name = contributor.artist?.name?.trim();
      if (!name) continue;
      const role = [contributor.role, contributor.subRole].filter(Boolean).join(' · ') || 'Crédito';
      const existing = groups.get(role) ?? [];
      if (!existing.includes(name)) existing.push(name);
      groups.set(role, existing);
    }
    return Array.from(groups.entries());
  }, [track?.contributors]);

  if (!track) {
    return (
      <View style={styles.message}>
        <Icon name="info" size={30} color={palette.accent} />
        <Text style={{ color: palette.muted, textAlign: 'center' }}>Reproduza uma faixa para ver créditos e detalhes técnicos.</Text>
      </View>
    );
  }

  const size = downloadSize(track);
  const dotColor = tierColor(signalPath.tier, palette, theme.online);

  const techRows: Array<[string, string | number | undefined]> = [
    ['Formato', track.codec?.toUpperCase()],
    ['Taxa de amostragem', track.samplingRate ? `${metadataNumber.format(track.samplingRate / 1000)} kHz` : undefined],
    ['Profundidade', track.bitDepth ? `${track.bitDepth} bits` : undefined],
    ['Taxa de bits', track.bitRate ? `${metadataNumber.format(track.bitRate)} kbps` : undefined],
    ['Canais', track.channelCount ? (track.channelCount === 2 ? 'Estéreo (2)' : track.channelCount === 1 ? 'Mono (1)' : `${track.channelCount}`) : undefined],
    ['ReplayGain (faixa)', typeof track.replayGain?.trackGain === 'number' ? `${track.replayGain.trackGain.toFixed(1)} dB` : undefined],
    ['ReplayGain (álbum)', typeof track.replayGain?.albumGain === 'number' ? `${track.replayGain.albumGain.toFixed(1)} dB` : undefined],
    ['Tamanho', size],
  ].filter(([, value]) => value !== undefined && value !== '') as Array<[string, string | number]>;

  const creditRows: Array<{ label: string; value: string; onPress?: () => void }> = [];
  if (track.artist) {
    creditRows.push({
      label: 'Artista',
      value: track.artist,
      onPress: track.artistId ? () => nav.go({ name: 'artist', id: track.artistId!, title: track.artist }) : undefined,
    });
  }
  if (track.albumArtist && track.albumArtist !== track.artist) {
    creditRows.push({ label: 'Artista do álbum', value: track.albumArtist });
  }
  if (track.album) {
    creditRows.push({
      label: 'Álbum',
      value: track.album,
      onPress: track.albumId ? () => nav.go({ name: 'album', id: track.albumId!, title: track.album, subtitle: track.artist }) : undefined,
    });
  }
  if (track.displayComposer) creditRows.push({ label: 'Compositor', value: track.displayComposer });
  if (track.genre) creditRows.push({ label: 'Gênero', value: track.genre });
  if (track.year) creditRows.push({ label: 'Ano', value: String(track.year) });
  if (track.bpm) creditRows.push({ label: 'BPM', value: String(track.bpm) });
  if (typeof track.playCount === 'number' && track.playCount > 0) {
    creditRows.push({ label: 'Reproduções', value: String(track.playCount) });
  }

  return (
    <ScrollView contentContainerStyle={styles.creditsList} showsVerticalScrollIndicator={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Abrir caminho do sinal: ${signalPath.label}`}
        onPress={onOpenSignalPath}
        style={({ pressed }) => [{ opacity: pressed ? 0.78 : 1 }]}
      >
        <GlassSurface interactive style={styles.creditCard} borderColor={palette.border}>
          <View style={styles.creditCardTop}>
            <View style={[styles.signalDot, { backgroundColor: dotColor }]} />
            <Text style={{ color: palette.ink, fontWeight: '800', fontSize: 15, flex: 1 }}>{signalPath.label}</Text>
            <Text style={{ color: palette.accent, fontWeight: '800', fontSize: 12 }}>{signalPath.badge}</Text>
            <Icon name="more" size={14} color={palette.muted} />
          </View>
          <Text style={{ color: palette.muted, fontSize: 13, lineHeight: 19 }}>{signalPath.summary}</Text>
        </GlassSurface>
      </Pressable>

      <GlassSurface style={styles.creditCard} borderColor={palette.border}>
        <Text accessibilityRole="header" style={[styles.creditHeading, { color: palette.ink }]}>Ficha técnica</Text>
        {creditRows.map((row) => (
          <View key={`${row.label}-${row.value}`} style={styles.creditRow}>
            <Text style={{ color: palette.muted, fontSize: 13, flex: 1 }}>{row.label}</Text>
            {row.onPress ? (
              <Pressable accessibilityRole="link" onPress={row.onPress} style={{ maxWidth: '62%' }}>
                <Text numberOfLines={2} style={{ color: palette.accent, fontSize: 14, fontWeight: '700', textAlign: 'right' }}>
                  {row.value}
                </Text>
              </Pressable>
            ) : (
              <Text selectable numberOfLines={2} style={{ color: palette.ink, fontSize: 14, fontWeight: '700', maxWidth: '62%', textAlign: 'right' }}>
                {row.value}
              </Text>
            )}
          </View>
        ))}

        {contributorGroups.map(([role, names]) => (
          <View key={role} style={styles.creditRow}>
            <Text style={{ color: palette.muted, fontSize: 13, flex: 1, textTransform: 'capitalize' }}>{role}</Text>
            <Text selectable style={{ color: palette.ink, fontSize: 14, fontWeight: '700', maxWidth: '62%', textAlign: 'right' }}>
              {names.join(', ')}
            </Text>
          </View>
        ))}

        {track.moods?.length ? (
          <View style={styles.moodWrap}>
            {track.moods.map((mood) => (
              <View key={mood} style={[styles.moodPill, { backgroundColor: palette.accentSoft, borderColor: palette.border }]}>
                <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '700' }}>{mood}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </GlassSurface>

      {techRows.length ? (
        <GlassSurface style={styles.creditCard} borderColor={palette.border}>
          <Text accessibilityRole="header" style={[styles.creditHeading, { color: palette.ink }]}>Qualidade de áudio</Text>
          {techRows.map(([label, value]) => (
            <View key={label} style={styles.creditRow}>
              <Text style={{ color: palette.muted, fontSize: 13, flex: 1 }}>{label}</Text>
              <Text selectable style={{ color: palette.ink, fontSize: 14, fontWeight: '700', maxWidth: '60%', textAlign: 'right' }}>
                {value}
              </Text>
            </View>
          ))}
        </GlassSurface>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  shrink: { flex: 1, minWidth: 0, gap: 2 },
  slot: { width: 44, height: 44 },
  rowTitle: { fontSize: 15, fontWeight: '700' },
  heartRing: { position: 'absolute', borderWidth: 2 },

  resumeOuter: { paddingHorizontal: 10, paddingTop: 6 },
  resumeBanner: {
    borderRadius: 16,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  resumeIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  resumeBtn: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },

  miniOuter: { paddingHorizontal: 0, paddingBottom: 2 },
  miniCapsule: {
    borderRadius: 22,
    boxShadow: '0 12px 28px rgba(0,0,0,0.32)',
  },
  miniCover: { borderRadius: 12, overflow: 'hidden', borderCurve: 'continuous' },
  miniInner: {
    paddingRight: 4,
    flexDirection: 'row',
    alignItems: 'center',
  },
  miniMain: {
    flex: 1,
    minWidth: 0,
    minHeight: 60,
    paddingVertical: 8,
    paddingLeft: 10,
    gap: 12,
    alignItems: 'center',
    flexDirection: 'row',
  },
  miniLoading: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  miniTrack: { position: 'absolute', left: 16, right: 16, bottom: 3, height: 3, borderRadius: 2, overflow: 'hidden' },

  playerHeader: { paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '700', opacity: 0.9 },
  columns: { flexDirection: 'row', gap: 14, paddingHorizontal: 14, paddingBottom: 8 },
  sidePanel: { borderRadius: 24, marginBottom: 4 },

  now: { flexGrow: 1, flexShrink: 0, alignItems: 'center', justifyContent: 'space-evenly', paddingHorizontal: 24, paddingVertical: 8, gap: 14 },
  playbackScroll: { flexGrow: 1, paddingBottom: 8 },
  coverStage: { alignItems: 'center', justifyContent: 'center' },
  stageBackdrop: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  metaBlock: { alignSelf: 'stretch', gap: 8, maxWidth: 460, marginHorizontal: 'auto', width: '100%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleMeta: { flex: 1, minWidth: 0, gap: 2 },
  trackTitle: { fontSize: 23, fontWeight: '800', letterSpacing: -0.5 },
  artistLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  signalPill: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  signalDot: { width: 8, height: 8, borderRadius: 4 },

  compactTrack: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  controls: { alignSelf: 'center', gap: 6, paddingBottom: 6 },
  timeline: { gap: 0 },
  seekArea: { height: 44, justifyContent: 'center' },
  slider: { height: 44, width: '100%' },
  timelineLabels: { paddingHorizontal: 10, flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  transport: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  playSlot: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  playButton: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 8 },
  utilityRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingTop: 2, flexWrap: 'wrap' },
  utilPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    minHeight: 44,
    borderRadius: 22,
  },
  status: { textAlign: 'center', fontSize: 13 },

  footerBarWrap: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 6 },
  footerBar: { borderRadius: 24, padding: 0, boxShadow: '0 10px 26px rgba(0,0,0,0.3)' },
  tabBar: { flexDirection: 'row', padding: 6 },
  tabPill: { position: 'absolute', top: 6, bottom: 6, left: 6, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
  tabItem: {
    flex: 1,
    minHeight: 46,
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  tabItemStacked: { flexDirection: 'column', gap: 4, paddingVertical: 6 },

  paneHeader: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  lyricTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sourceBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  lyricHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  followButton: { minHeight: 34, paddingHorizontal: 10, borderRadius: 17, justifyContent: 'center' },
  translateBtn: {
    minWidth: 36,
    height: 36,
    paddingHorizontal: 8,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  translationBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  offsetBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  offsetControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  offsetBtn: { minHeight: 32, paddingHorizontal: 10, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  offsetValue: { minHeight: 32, minWidth: 56, paddingHorizontal: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', alignItems: 'center' },
  message: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 28, flex: 1 },
  retryButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lyricList: { paddingHorizontal: 14, paddingBottom: 42, gap: 6 },
  lyric: { borderRadius: 14, borderCurve: 'continuous', paddingHorizontal: 12, paddingVertical: 8 },

  queueTitle: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  queueTitleLeft: { flexDirection: 'row', alignItems: 'baseline', gap: 8, flexShrink: 1 },
  queueTitleActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  historyToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34 },
  autoplayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    minHeight: 30,
    borderRadius: 15,
  },
  clearButton: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, minHeight: 30, borderRadius: 15 },
  queueRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6 },
  queueMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },

  creditsList: { padding: 14, gap: 12, paddingBottom: 32 },
  creditCard: { borderRadius: 18, padding: 14, gap: 10 },
  creditCardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  creditHeading: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2 },
  creditRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  moodWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 4 },
  moodPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },

  modalHost: { flex: 1, justifyContent: 'flex-end' },
  modalBody: { flexShrink: 1 },
  mediaDescription: { paddingHorizontal: 20, paddingBottom: 12, fontSize: 13 },
  signalSheet: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  signalSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 20,
    paddingRight: 10,
    paddingTop: 14,
    paddingBottom: 6,
  },
  signalSheetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  signalNodes: { paddingHorizontal: 20, paddingBottom: 18 },
  signalNodeRow: { flexDirection: 'row', gap: 12 },
  signalRail: { width: 16, alignItems: 'center' },
  signalNodeDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  signalLine: { width: 2, flex: 1, minHeight: 24, marginVertical: 4 },
  signalNodeBody: { flex: 1, paddingBottom: 14, gap: 2 },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  speedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 18,
  },
  speedChip: {
    minWidth: '28%',
    flexGrow: 1,
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaChip: { minWidth: '45%', minHeight: 58, paddingHorizontal: 10, gap: 2 },
});

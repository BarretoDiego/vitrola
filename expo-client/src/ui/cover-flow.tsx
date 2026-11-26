import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, BackHandler, Easing, FlatList, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions, type FlatListProps } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useDiscoteca } from '../data';
import { useAlbum } from '../data/catalog';
import { useMedia, useMediaLibrary } from '../media';
import { useNav, type LibrarySection } from '../nav';
import { Cover, TrackCover } from './components';
import { coverAngles, coverDimensions, coverDistances, coverIndex, coverScale, coverShade, coverSpread } from './cover-flow-motion';
import { GlassSurface } from './glass';
import { Artwork, Icon, IconButton, formatTime, usePalette, type IconName } from './primitives';
import { useReducedMotion } from './waveform';

export type CoverFlowItem = {
  id: string;
  title: string;
  subtitle?: string;
  coverArt?: string;
  artworkUri?: string;
  icon: IconName;
  album?: boolean;
  open: () => void;
  more?: () => void;
};

export const coverFlowSections = [
  { id: 'albums', title: 'Álbuns' },
  { id: 'artists', title: 'Artistas' },
  { id: 'genres', title: 'Gêneros' },
  { id: 'podcasts', title: 'Podcasts' },
] as const;
export const isCoverFlowSection = (section: LibrarySection) => coverFlowSections.some(item => item.id === section);

const stageBackground = '#14101d';
const stageInk = '#fff4fa';
const stageMuted = '#cfc0d9';
const glassTint = 'rgba(54,40,68,0.76)';
const glassEdge = 'rgba(236,214,248,0.26)';

export function useCoverFlowMode() {
  const { width, height } = useWindowDimensions();
  const { preferences, updatePreferences } = useDiscoteca();
  const landscape = width > height;
  return {
    landscape,
    enabled: landscape && preferences.coverFlowLandscape,
    toggle: () => updatePreferences({ coverFlowLandscape: !preferences.coverFlowLandscape }),
  };
}

export function CoverFlowButton() {
  const mode = useCoverFlowMode();
  const theme = usePalette();
  if (!mode.landscape) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={mode.enabled ? 'Voltar à lista' : 'Ativar Cover Flow'}
      onPress={mode.toggle}
      style={({ pressed }) => [styles.toggle, { backgroundColor: theme.accentSoft, opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name="coverFlow" size={18} color={theme.accent} />
      <Text style={[styles.toggleLabel, { color: theme.ink }]}>{mode.enabled ? 'Lista' : 'Cover Flow'}</Text>
    </Pressable>
  );
}

export function CoverFlowWorkspace({ title, children, chooseSection, onBack, actions }: {
  title?: string;
  children: ReactNode;
  chooseSection?: (section: LibrarySection) => void;
  onBack?: () => void;
  actions?: ReactNode;
}) {
  const flow = useCoverFlowMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <View style={styles.workspace}>
      <LinearGradient pointerEvents="none" colors={['#28192e', '#21192e', stageBackground, '#0e0b15']}
        locations={[0, 0.45, 0.76, 1]} style={StyleSheet.absoluteFill} />
      <View style={styles.toolbar}>
        <GlassSurface interactive tintColor={glassTint} borderColor={glassEdge} opaqueColor="#30233d" style={styles.glassRow}>
          {onBack ? <IconButton name="back" label="Voltar" color={stageInk} onPress={onBack} /> : null}
          {chooseSection ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Catálogo: ${title}`} accessibilityState={{ expanded: menuOpen }}
              onPress={() => setMenuOpen(!menuOpen)} style={styles.toggle}>
              <Text numberOfLines={1} style={[styles.toggleLabel, { color: stageInk }]}>{title}</Text>
              <Icon name="collapse" size={16} color={stageMuted} />
            </Pressable>
          ) : <Text accessibilityRole="header" numberOfLines={1} style={styles.heading}>{title}</Text>}
        </GlassSurface>
        <GlassSurface interactive tintColor={glassTint} borderColor={glassEdge} opaqueColor="#30233d" style={styles.glassRow}>
          {actions}
          <Pressable accessibilityRole="button" accessibilityLabel="Voltar à lista" onPress={flow.toggle} style={styles.toggle}>
            <Icon name="playlist" size={18} color={stageInk} />
            <Text style={[styles.toggleLabel, { color: stageInk }]}>Lista</Text>
          </Pressable>
        </GlassSurface>
      </View>
      <View style={styles.fill} accessibilityElementsHidden={menuOpen} importantForAccessibility={menuOpen ? 'no-hide-descendants' : 'auto'}
        pointerEvents={menuOpen ? 'none' : 'auto'}>
        {children}
      </View>
      <CoverFlowTransport />
      {menuOpen && chooseSection ? (
        <Modal transparent presentationStyle="overFullScreen" supportedOrientations={['landscape-left', 'landscape-right']}
          statusBarTranslucent navigationBarTranslucent onRequestClose={closeMenu}>
          <View style={styles.fill} accessibilityViewIsModal onAccessibilityEscape={closeMenu}>
            <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={closeMenu} />
            <GlassSurface tintColor="#2b2036" borderColor={glassEdge} opaqueColor="#30233d" style={styles.menu}>
              {coverFlowSections.map(section => (
                <Pressable key={section.id} accessibilityRole="button" accessibilityState={{ selected: section.title === title }}
                  onPress={() => { closeMenu(); chooseSection(section.id); }} style={styles.menuItem}>
                  <Text style={[styles.toggleLabel, { color: stageInk }]}>{section.title}</Text>
                </Pressable>
              ))}
            </GlassSurface>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

export function CoverFlowEmpty({ title, loading, error, retry }: {
  title: string; loading: boolean; error?: string | null; retry: () => void;
}) {
  return (
    <View style={styles.empty}>
      {loading ? <ActivityIndicator accessibilityLabel="Carregando catálogo" color={stageInk} /> :
        error ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Tentar carregar novamente" style={styles.toggle} onPress={retry}>
            <Icon name="refresh" size={18} color={stageInk} />
            <Text style={styles.title}>Tentar novamente</Text>
          </Pressable>
        ) : <Text style={styles.title}>{title}</Text>}
    </View>
  );
}

function CoverFlowTransport() {
  const nav = useNav();
  const media = useMedia();
  const { track, isPlaying, isLoading, position, duration, repeat, queue, queueIndex } = media;
  if (!track) return null;
  const canGoNext = queueIndex < queue.length - 1 || repeat === 'all' || (repeat === 'one' && queue.length === 1);
  const canGoBack = queueIndex > 0 || position > 3 || repeat === 'all';
  const progress = duration > 0 && track.kind !== 'radio' ? Math.min(1, Math.max(0, position / duration)) : 0;

  return (
    <GlassSurface interactive tintColor={glassTint} borderColor={glassEdge} opaqueColor="#30233d" style={[styles.glassRow, styles.transport]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Abrir player, ${track.title}`} onPress={nav.openPlayer} style={styles.transportTitle}>
        <TrackCover track={track} size={32} />
        <View style={styles.fill}>
          <Text numberOfLines={1} style={styles.trackTitle}>{track.title}</Text>
          {track.artist ? <Text numberOfLines={1} style={styles.trackArtist}>{track.artist}</Text> : null}
        </View>
      </Pressable>
      <IconButton name="backward" label="Faixa anterior" color={stageInk} disabled={!canGoBack} onPress={() => void media.previous()} />
      {isLoading ? <ActivityIndicator accessibilityLabel="Carregando áudio" color={stageInk} style={styles.loading} /> : (
        <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pausar' : 'Reproduzir'}
          color={stageInk} onPress={() => void media.toggle()} />
      )}
      <IconButton name="forward" label="Próxima faixa" color={stageInk} disabled={!canGoNext} onPress={() => void media.next()} />
      {progress > 0 ? <View pointerEvents="none" style={[styles.progress, { width: `${progress * 100}%` }]} /> : null}
    </GlassSurface>
  );
}

const CoverDepth = createContext(0);
type Cell = NonNullable<FlatListProps<CoverFlowItem>['CellRendererComponent']>;
const CoverCell: Cell = ({ index, children, style, onLayout, onFocusCapture }) => {
  const center = useContext(CoverDepth);
  return <View style={[style, { zIndex: Math.max(0, 128 - Math.abs(index - center)) }]}
    onLayout={onLayout} onFocusCapture={onFocusCapture}>{children}</View>;
};

function SleeveArt({ item, size }: { item: CoverFlowItem; size: number }) {
  return item.artworkUri ? <Artwork uri={item.artworkUri} size={size} seed={item.title} icon={item.icon} /> :
    <Cover id={item.coverArt} size={size} seed={item.title} icon={item.icon} />;
}

const FlowCard = memo(function FlowCard({ item, itemIndex, active, still, side, pitch, offset, flip, open, goTo }: {
  item: CoverFlowItem;
  itemIndex: number;
  active: boolean;
  still: boolean;
  side: number;
  pitch: number;
  offset: Animated.Value;
  flip: Animated.Value;
  open: (item: CoverFlowItem) => void;
  goTo: (index: number) => void;
}) {
  const motion = useMemo(() => {
    if (still) return undefined;
    const inputRange = coverDistances.map(distance => (itemIndex + distance) * pitch);
    return {
      opacity: offset.interpolate({ inputRange, outputRange: coverShade, extrapolate: 'clamp' }),
      transform: [
        { translateX: offset.interpolate({ inputRange, outputRange: coverSpread.map(value => value * side), extrapolate: 'clamp' }) },
        { perspective: side * 3.6 },
        { rotateY: offset.interpolate({ inputRange, outputRange: coverAngles, extrapolate: 'clamp' }) },
        { scale: offset.interpolate({ inputRange, outputRange: coverScale, extrapolate: 'clamp' }) },
      ],
    };
  }, [itemIndex, offset, pitch, side, still]);
  const turn = useMemo(() => ({
    opacity: flip.interpolate({ inputRange: [0, 0.43, 0.51, 1], outputRange: [1, 1, 0, 0] }),
    transform: [{ perspective: side * 4 }, { rotateY: flip.interpolate({
      inputRange: [0, 0.5, 1], outputRange: ['0deg', '-90deg', '-90deg'],
    }) }],
  }), [flip, side]);

  return (
    <View style={[styles.slot, { width: pitch }]}>
      <Animated.View style={motion}>
        <Animated.View style={active ? turn : undefined}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.title}
            accessibilityHint={active ? item.album ? 'Mostra as faixas do álbum' : 'Abre a seleção' : 'Traz a capa ao centro'}
            accessibilityState={{ selected: active }}
            accessibilityActions={item.more ? [{ name: 'more', label: 'Mais opções' }] : undefined}
            onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'more') item.more?.(); }}
            onPress={active ? () => open(item) : () => goTo(itemIndex)}
            onLongPress={item.more}
            style={[styles.art, active && styles.frontArt]}
          >
            <SleeveArt item={item} size={side} />
          </Pressable>
          {!still ? (
            <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={[styles.mirror, { height: Math.round(side * 0.22), width: side }]}>
              <View style={styles.reflectedArt}><SleeveArt item={item} size={side} /></View>
              <LinearGradient colors={['rgba(20,16,29,0.05)', 'rgba(20,16,29,0.76)', stageBackground]}
                locations={[0, 0.6, 1]} style={StyleSheet.absoluteFill} />
            </View>
          ) : null}
        </Animated.View>
      </Animated.View>
    </View>
  );
});

export const CoverFlow = memo(function CoverFlow({ items, onEndReached }: {
  items: CoverFlowItem[];
  onEndReached?: () => void;
}) {
  const nav = useNav();
  const reduceMotion = useReducedMotion();
  const list = useRef<FlatList<CoverFlowItem>>(null);
  const offset = useRef(new Animated.Value(0)).current;
  const flip = useRef(new Animated.Value(0)).current;
  const indexRef = useRef(0);
  const previousPitch = useRef(0);
  const [index, setIndex] = useState(0);
  const [reverse, setReverse] = useState<string>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { side, pitch } = coverDimensions(size.width, size.height, reduceMotion);
  const selectedIndex = Math.min(index, items.length - 1);
  const selected = items[selectedIndex];
  const opened = reverse ? items.find(item => reverse === item.id) : undefined;
  const hideRow = Boolean(opened);

  const onScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { x: offset } } }], {
    useNativeDriver: true,
    listener: (event: { nativeEvent: { contentOffset: { x: number } } }) => {
      const next = coverIndex(event.nativeEvent.contentOffset.x, pitch, items.length);
      if (next !== indexRef.current) {
        indexRef.current = next;
        setIndex(next);
      }
    },
  }), [items.length, offset, pitch]);

  useEffect(() => {
    const next = coverIndex(indexRef.current, 1, items.length);
    if (previousPitch.current === pitch && next === indexRef.current) return;
    previousPitch.current = pitch;
    indexRef.current = next;
    setIndex(next);
    list.current?.scrollToOffset({ offset: next * pitch, animated: false });
    offset.setValue(next * pitch);
  }, [items.length, offset, pitch]);

  const goTo = useCallback((next: number) => {
    list.current?.scrollToOffset({ offset: next * pitch, animated: !reduceMotion });
  }, [pitch, reduceMotion]);

  const turn = useCallback((toValue: number, done?: () => void) => {
    Animated.timing(flip, { toValue, duration: reduceMotion ? 0 : 350, easing: Easing.inOut(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished) done?.(); });
  }, [flip, reduceMotion]);

  const open = useCallback((item: CoverFlowItem) => {
    if (!item.album) { item.open(); return; }
    list.current?.scrollToOffset({ offset: indexRef.current * pitch, animated: false });
    setReverse(item.id);
    turn(1);
  }, [pitch, turn]);

  const close = useCallback(() => turn(0, () => setReverse(undefined)), [turn]);
  const frontOpacity = useMemo(() => flip.interpolate({
    inputRange: [0, 0.36, 0.6, 1], outputRange: [1, 1, 0, 0],
  }), [flip]);
  useEffect(() => () => flip.stopAnimation(), [flip]);
  useEffect(() => {
    if (!reverse || nav.playerOpen) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => back.remove();
  }, [close, nav.playerOpen, reverse]);

  return (
    <View style={styles.fill}>
      <Animated.View style={[styles.shelf, { opacity: frontOpacity }]}>
        <View style={styles.fill} accessibilityElementsHidden={hideRow} importantForAccessibility={hideRow ? 'no-hide-descendants' : 'auto'}
          pointerEvents={hideRow ? 'none' : 'auto'} onLayout={({ nativeEvent: { layout } }) => setSize(previous =>
            previous.width === layout.width && previous.height === layout.height ? previous : { width: layout.width, height: layout.height })}>
          <LinearGradient pointerEvents="none" colors={['transparent', '#302237', stageBackground, stageBackground]}
            locations={[0.41, 0.66, 0.84, 1]}
            style={StyleSheet.absoluteFill} />
          {size.width > 0 && size.height > 0 ? (
            <CoverDepth.Provider value={selectedIndex}>
              <Animated.FlatList
                ref={list}
                horizontal
                data={items}
                keyExtractor={item => item.id}
                CellRendererComponent={CoverCell}
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                snapToInterval={pitch}
                decelerationRate={reduceMotion ? 'fast' : 'normal'}
                disableIntervalMomentum={reduceMotion}
                onScroll={onScroll}
                onEndReached={onEndReached}
                onEndReachedThreshold={1}
                getItemLayout={(_, itemIndex) => ({ index: itemIndex, length: pitch, offset: itemIndex * pitch })}
                initialNumToRender={13}
                windowSize={5}
                removeClippedSubviews={false}
                contentContainerStyle={{ alignItems: 'center', paddingHorizontal: Math.max(0, (size.width - pitch) / 2) }}
                renderItem={({ item, index: itemIndex }) => (
                  <FlowCard item={item} itemIndex={itemIndex} active={itemIndex === selectedIndex} still={reduceMotion}
                    side={side} pitch={pitch} offset={offset} flip={flip} open={open} goTo={goTo} />
                )}
              />
            </CoverDepth.Provider>
          ) : null}
        </View>
      </Animated.View>
      {selected ? (
        <Animated.View style={[styles.caption, { opacity: frontOpacity }]} accessibilityElementsHidden={hideRow}
          importantForAccessibility={hideRow ? 'no-hide-descendants' : 'auto'} pointerEvents={hideRow ? 'none' : 'auto'}>
          <IconButton name="back" label="Capa anterior" color={stageInk} disabled={selectedIndex <= 0} onPress={() => goTo(selectedIndex - 1)} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Abrir ${selected.title}`} style={styles.captionText} onPress={() => open(selected)}>
            <Text numberOfLines={1} style={styles.title}>{selected.title}</Text>
            {selected.subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{selected.subtitle}</Text> : null}
          </Pressable>
          <IconButton name="more" label="Próxima capa" color={stageInk} disabled={selectedIndex >= items.length - 1} onPress={() => goTo(selectedIndex + 1)} />
        </Animated.View>
      ) : null}
      {opened ? <CoverFlowAlbum key={opened.id} item={opened} artSize={Math.min(side, 160)} flip={flip} onClose={close}
        onOpenDetails={() => { flip.setValue(0); setReverse(undefined); opened.open(); }} /> : null}
    </View>
  );
});

function CoverFlowAlbum({ item, artSize, flip, onClose, onOpenDetails }: {
  item: CoverFlowItem; artSize: number; flip: Animated.Value; onClose: () => void; onOpenDetails: () => void;
}) {
  const query = useAlbum(item.id);
  const { play, track } = useMediaLibrary();
  const tracks = query.data?.tracks ?? [];
  const reverseStyle = useMemo(() => ({
    opacity: flip.interpolate({ inputRange: [0, 0.5, 0.65, 1], outputRange: [0, 0, 1, 1] }),
    transform: [{ perspective: 1100 }, { rotateY: flip.interpolate({
      inputRange: [0, 0.5, 1], outputRange: ['82deg', '82deg', '0deg'],
    }) }],
  }), [flip]);

  return (
    <Animated.View accessibilityViewIsModal onAccessibilityEscape={onClose} style={[styles.albumReverse, reverseStyle]}>
      <View style={styles.albumArt}><SleeveArt item={item} size={Math.max(56, artSize)} /></View>
      <GlassSurface tintColor="#2a2036" borderColor={glassEdge} opaqueColor="#30233d" style={[styles.fill, styles.detail]}>
        <View style={styles.detailHeader}>
          <IconButton name="back" label="Voltar às capas" color={stageInk} onPress={onClose} />
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, styles.fill]}>{item.title}</Text>
          <IconButton name="more" label="Abrir detalhes do álbum" color={stageInk} onPress={onOpenDetails} />
        </View>
        {query.loading ? <ActivityIndicator accessibilityLabel="Carregando faixas" color={stageInk} style={styles.loading} />
          : query.error ? (
            <Pressable accessibilityRole="button" onPress={query.reload} style={styles.detailMessage}>
              <Text style={styles.subtitle}>Falha ao carregar as faixas. Tentar novamente.</Text>
            </Pressable>
          ) : (
            <FlatList data={tracks} keyExtractor={song => song.id}
              ListEmptyComponent={<Text style={[styles.subtitle, styles.detailMessage]}>Nenhuma faixa neste álbum.</Text>}
              renderItem={({ item: song, index }) => (
                <Pressable accessibilityRole="button" accessibilityLabel={`Reproduzir ${song.title}`}
                  accessibilityState={{ selected: track?.id === song.id }}
                  onPress={() => void play(song, tracks)} style={({ pressed }) => [styles.songRow, { opacity: pressed ? 0.7 : 1 }]}>
                  <Text style={styles.subtitle}>{index + 1}</Text>
                  <Text numberOfLines={1} style={[styles.trackTitle, styles.fill]}>{song.title}</Text>
                  {song.duration ? <Text style={styles.subtitle}>{formatTime(song.duration)}</Text> : null}
                </Pressable>
              )} />
          )}
      </GlassSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  workspace: { flex: 1, backgroundColor: stageBackground, paddingTop: 4, paddingBottom: 4 },
  toolbar: { zIndex: 1, paddingHorizontal: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  glassRow: { borderRadius: 26, flexDirection: 'row', alignItems: 'center' },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 22 },
  toggleLabel: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  heading: { fontSize: 15, fontWeight: '700', color: stageInk, paddingHorizontal: 12, flexShrink: 1 },
  menu: { position: 'absolute', top: 52, left: 14, minWidth: 160, borderRadius: 22, paddingVertical: 3 },
  menuItem: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  transport: { alignSelf: 'center', maxWidth: 448, width: '73%', minHeight: 46, marginTop: 2 },
  transportTitle: { minHeight: 44, flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8 },
  trackTitle: { fontSize: 14, fontWeight: '700', color: stageInk },
  trackArtist: { fontSize: 11, color: stageMuted },
  progress: { position: 'absolute', bottom: 0, left: 0, height: 2, backgroundColor: '#d6a7ee', opacity: 0.75 },
  loading: { width: 44, minHeight: 44 },
  shelf: { flex: 1, overflow: 'hidden' },
  slot: { alignItems: 'center', justifyContent: 'center' },
  art: { borderWidth: 1, borderColor: 'rgba(238,213,255,0.24)', borderRadius: 17, overflow: 'hidden', borderCurve: 'continuous' },
  frontArt: { borderColor: 'rgba(245,224,255,0.65)' },
  mirror: { marginTop: 2, overflow: 'hidden' },
  reflectedArt: { opacity: 0.35, transform: [{ scaleY: -1 }] },
  caption: { minHeight: 50, flexDirection: 'row', alignItems: 'center', alignSelf: 'center', width: '100%', maxWidth: 618, paddingHorizontal: 8 },
  captionText: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  title: { fontWeight: '800', fontSize: 18, color: stageInk },
  subtitle: { fontSize: 13, color: stageMuted },
  albumReverse: { ...StyleSheet.absoluteFill, backgroundColor: stageBackground, flexDirection: 'row', gap: 16, paddingHorizontal: 18, paddingVertical: 6 },
  albumArt: { justifyContent: 'center' },
  detail: { borderRadius: 22 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  detailMessage: { padding: 12 },
  songRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
});

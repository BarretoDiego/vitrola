import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Accelerometer } from 'expo-sensors';
import { LinearGradient } from 'expo-linear-gradient';
import Slider from '@react-native-community/slider';
import {
  ActivityIndicator, Alert, Animated, Easing, FlatList, Modal, Pressable, ScrollView, StyleSheet,
  Text, View, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getActiveLyricIndex, getLyricsLines, useMedia, useMediaLibrary, type MediaTrack } from '../media';
import { Action, Artwork, Icon, IconButton, common, formatTime, usePalette } from './primitives';
import { LiveWave, ProgressWave, useReducedMotion } from './waveform';

type LyricLoader = (trackId: string) => Promise<MediaTrack['lyrics']>;
type Pane = 'playback' | 'lyrics' | 'queue';

const paneLabels = { playback: 'Reprodução', lyrics: 'Letra', queue: 'Fila' };

function audioIcon(track: MediaTrack | null) {
  return track?.kind === 'podcast' ? 'podcast' : track?.kind === 'radio' ? 'radio' : 'music';
}

export function MiniPlayer({visible, onOpen}: {visible: boolean; onOpen: () => void}) {
  const theme = usePalette();
  const media = useMedia();
  const { track, isPlaying, isLoading, duration, position, error } = media;
  const ratio = duration > 0 && track?.kind !== 'radio' ? Math.max(0, Math.min(1, position / duration)) : 0;
  return (
    <View style={[styles.mini, {borderColor: theme.border, backgroundColor: theme.elevated}]}>
      <LinearGradient colors={[theme.elevated, theme.surface]} start={{x: 0, y: 0}} end={{x: 1, y: 1}}
        pointerEvents="none" style={StyleSheet.absoluteFill} />
      <Pressable accessibilityRole="button" accessibilityLabel="Abrir player"
        onPress={onOpen}
        style={({pressed}) => [styles.miniMain, {opacity: pressed ? 0.7 : 1}]}
      >
        <Artwork size={42} uri={track?.artworkUri} headers={track?.artworkHeaders} seed={track?.title} icon={audioIcon(track)} />
        <View style={styles.shrink}>
          <Text style={[styles.rowTitle, {color: theme.ink}]} numberOfLines={1}>{track?.title ?? 'Nenhum áudio em reprodução'}</Text>
          <Text style={{color: error ? theme.danger : theme.muted, fontSize: 12}} numberOfLines={1}>
            {error ? 'Falha na reprodução' : isLoading ? 'Carregando áudio…' : track?.artist ?? (track?.kind === 'radio' ? 'Ao vivo' : 'Abra o player')}
          </Text>
        </View>
        <Icon name="expand" size={16} color={theme.muted} />
      </Pressable>
      {isLoading
        ? <View style={styles.miniLoading} accessibilityRole="progressbar" accessibilityLabel="Carregando áudio">
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
        : <IconButton name={isPlaying ? 'pause' : error ? 'refresh' : 'play'} warm disabled={!track}
            label={isPlaying ? 'Pausar' : error ? 'Tentar reproduzir novamente' : 'Reproduzir'} onPress={() => void media.toggle()} />}
      {track?.kind === 'radio' ? <LiveWave compact playing={visible && isPlaying && !isLoading} /> : null}
      {track && duration > 0 && track.kind !== 'radio' ? (
        <ProgressWave compact progress={ratio} playing={visible && isPlaying && !isLoading} />
      ) : null}
    </View>
  );
}

export function Player({ visible, onClose, loadLyrics }: {visible: boolean; onClose: () => void; loadLyrics: LyricLoader}) {
  const [pane, setPane] = useState<Pane>('playback');
  const theme = usePalette();
  const reduce = useReducedMotion();
  const { width, height, fontScale } = useWindowDimensions();
  const wide = width >= 850 || (width >= 680 && width > height);
  const { track } = useMediaLibrary();
  const hasLyrics = track?.kind !== 'podcast' && track?.kind !== 'radio';
  const sideDefault: Pane = hasLyrics ? 'lyrics' : 'queue';
  const activePane = wide && pane === 'playback' ? sideDefault
    : pane === 'lyrics' && !hasLyrics ? (wide ? 'queue' : 'playback') : pane;
  const panes: Pane[] = wide ? (hasLyrics ? ['lyrics', 'queue'] : ['queue'])
    : (hasLyrics ? ['playback', 'lyrics', 'queue'] : ['playback', 'queue']);

  return (
    <Modal visible={visible} animationType={reduce ? 'none' : 'slide'} presentationStyle="fullScreen" onRequestClose={onClose}
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}>
      <LinearGradient colors={theme.hero} style={styles.fill}>
        <SafeAreaView style={styles.fill} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.playerHeader}>
            <IconButton name="collapse" label="Minimizar player" onPress={onClose} />
            <Text style={[common.heading, {color: theme.ink, flex: 1}]} accessibilityRole="header" numberOfLines={1}>
              {track?.kind === 'radio' ? 'Rádio' : track?.kind === 'podcast' ? 'Podcast' : 'Player'}
            </Text>
            {panes.length > 1 ? <View accessibilityRole="tablist" style={[styles.segment, {backgroundColor: theme.surface}]}>
              {panes.map((value) => {
                const active = activePane === value;
                return (
                  <Pressable key={value} accessibilityRole="tab" accessibilityState={{selected: active}}
                    accessibilityLabel={paneLabels[value]} onPress={() => setPane(value)}
                    style={({pressed}) => [styles.segmentChoice, {
                      opacity: pressed ? 0.6 : 1,
                      backgroundColor: active ? theme.accentSoft : 'transparent',
                    }]}>
                    {width < 420 * fontScale
                      ? <Icon name={value === 'playback' ? 'album' : value === 'lyrics' ? 'lyrics' : 'playlist'} color={active ? theme.accent : theme.muted} size={19} />
                      : <Text style={{color: active ? theme.accent : theme.muted, fontWeight: '700', fontSize: 13}}>{paneLabels[value]}</Text>}
                  </Pressable>
                );
              })}
            </View> : null}
          </View>
          <View style={[styles.fill, wide && styles.twoColumns]}>
            {(wide || activePane === 'playback') && <Playback key={track?.id ?? 'none'} visible={visible} wide={wide} />}
            {(wide || activePane !== 'playback') && (
              <View style={[styles.fill, styles.sidePanel, {backgroundColor: theme.background, borderColor: theme.border}]}>
                {activePane === 'queue'
                  ? <Queue />
                  : <Lyrics key={track?.id ?? 'none'} visible={visible} loadLyrics={loadLyrics} />}
              </View>
            )}
          </View>
        </SafeAreaView>
      </LinearGradient>
    </Modal>
  );
}

function Record({ track, playing, visible, size }: {track: MediaTrack | null; playing: boolean; visible: boolean; size: number}) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const spin = useRef(new Animated.Value(0)).current;
  const tilt = useRef(new Animated.ValueXY()).current;
  const arm = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!playing || !visible || reduce) return;
    const loop = Animated.loop(Animated.timing(spin, {
      toValue: 1, duration: 18500, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [playing, visible, reduce, spin]);

  useEffect(() => {
    const destination = playing ? 1 : 0;
    if (reduce) { arm.setValue(destination); return; }
    const motion = Animated.timing(arm, {toValue: destination, duration: 220, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [arm, playing, reduce]);

  useEffect(() => {
    if (!visible || reduce || process.env.EXPO_OS === 'web') return;
    let mounted = true;
    let subscription: ReturnType<typeof Accelerometer.addListener> | undefined;
    let previousX = 0;
    let previousY = 0;
    let origin: { x: number; y: number } | undefined;
    void Accelerometer.isAvailableAsync().then((available) => {
      if (!available || !mounted) return;
      Accelerometer.setUpdateInterval(100);
      subscription = Accelerometer.addListener(({x, y}) => {
        origin ??= { x, y };
        previousX += (Math.max(-0.6, Math.min(0.6, x - origin.x)) - previousX) * 0.25;
        previousY += (Math.max(-0.6, Math.min(0.6, y - origin.y)) - previousY) * 0.25;
        tilt.setValue({x: previousX, y: previousY});
      });
    }).catch(() => {});
    return () => { mounted = false; subscription?.remove(); tilt.setValue({x: 0, y: 0}); };
  }, [tilt, reduce, visible]);

  const turn = spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']});
  const rotateX = tilt.y.interpolate({inputRange: [-0.6, 0.6], outputRange: ['-3deg', '3deg'], extrapolate: 'clamp'});
  const rotateY = tilt.x.interpolate({inputRange: [-0.6, 0.6], outputRange: ['3deg', '-3deg'], extrapolate: 'clamp'});
  const needle = arm.interpolate({inputRange: [0, 1], outputRange: ['0deg', '16deg']});
  return (
    <Animated.View style={[
      styles.recordDeck, {width: size, height: size, backgroundColor: theme.elevated, borderColor: theme.border,
        transform: [{perspective: 520}, {rotateX}, {rotateY}]},
    ]}>
      <LinearGradient colors={theme.hero} start={{x: 0, y: 0}} end={{x: 1, y: 1}} style={StyleSheet.absoluteFill} />
      <Animated.View style={[
        styles.vinyl, {width: size * 0.82, height: size * 0.82, borderRadius: size, transform: [{rotate: turn}]},
      ]}>
        <LinearGradient colors={['#45404B', '#151219', '#100D14', '#3B3445']}
          locations={[0, 0.38, 0.7, 1]} style={StyleSheet.absoluteFill} />
        {[0.87, 0.77, 0.68, 0.6, 0.51].map((ring) => (
          <View key={ring} style={{
            position: 'absolute', borderRadius: size, width: size * ring * 0.82, height: size * ring * 0.82,
            borderWidth: StyleSheet.hairlineWidth, borderColor: '#6A617478',
          }} />
        ))}
        <Artwork uri={track?.artworkUri} headers={track?.artworkHeaders} size={size * 0.37}
          seed={track?.title} icon={audioIcon(track)} round />
        <View style={[styles.spindle, {backgroundColor: theme.surface}]} />
      </Animated.View>
      <View style={[styles.armBase, {borderColor: theme.border}, {right: size * 0.06, top: size * 0.065}]} />
      <Animated.View style={[styles.arm, {right: size * 0.095, top: size * 0.14, height: size * 0.23, transform: [{rotate: needle}]}]} />
    </Animated.View>
  );
}

function Playback({ visible, wide }: {visible: boolean; wide: boolean}) {
  const media = useMedia();
  const theme = usePalette();
  const { width, height } = useWindowDimensions();
  const {track, duration, position, isLoading, isPlaying, queue, queueIndex, shuffle, repeat, isOfflinePlayback, isAdaptivePlayback} = media;
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<number>();
  const seekWidth = useRef(0);
  useEffect(() => { setScrub(null); setHover(undefined); }, [track?.id]);
  const download = track ? media.downloads[track.id] : undefined;
  const seekable = duration > 0 && track?.kind !== 'radio' && !isLoading;
  const viewPosition = Math.min(duration || 0, scrub ?? position ?? 0);
  const compact = wide && height < 520;
  const maxArt = compact ? Math.min(112, height * 0.25)
    : wide ? Math.min(188, height * 0.32) : Math.min(340, height * 0.36);
  const artSize = Math.max(compact ? 76 : 118, Math.min(width - 64, maxArt));

  function toggleDownload(selected: MediaTrack) {
    if (download?.status === 'queued' || download?.status === 'downloading') void media.cancelDownload(selected.id);
    else if (download?.status === 'ready') Alert.alert('Remover download?', 'A cópia offline será removida do aparelho.', [
      {text: 'Cancelar', style: 'cancel'}, {text: 'Remover', style: 'destructive', onPress: () => void media.removeDownload(selected.id)},
    ]);
    else void media.downloadTrack(selected);
  }

  const source = track?.kind === 'radio' ? 'Ao vivo' : track?.kind === 'preview' ? 'Prévia' : track && [
    isOfflinePlayback ? 'Offline' : isAdaptivePlayback ? 'Streaming adaptativo' : undefined,
    isAdaptivePlayback ? undefined : track.codec?.toUpperCase(),
  ].filter(Boolean).join(' · ');

  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.playbackContent, wide && {paddingTop: 4, gap: 10}, compact && {gap: 7}]}
      keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
      <View style={[styles.playbackOverview, compact && styles.playbackOverviewCompact]}>
        <Record track={track} playing={isPlaying} visible={visible} size={artSize} />
        <View style={[styles.labels, compact && styles.labelsCompact]}>
          <Text style={[styles.trackTitle, {color: theme.ink}, compact && styles.trackTitleCompact]}
            accessibilityRole="header">{track?.title ?? 'Escolha o que ouvir'}</Text>
          {track?.artist ? (
            <Text style={[common.body, {color: theme.muted, textAlign: compact ? 'left' : 'center'}]}>
              {[track.artist, track.album === track.artist ? undefined : track.album].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {source ? <Text style={{color: track?.kind === 'radio' ? theme.online : theme.accent, fontWeight: '700', fontSize: 13}}>{source}</Text> : null}
        </View>
      </View>
      {track && track.kind !== 'radio' ? <View style={styles.timeline}>
        <View style={styles.seekArea} onLayout={event => { seekWidth.current = event.nativeEvent.layout.width; }}
          onPointerMove={event => {
            const {pointerType, offsetX} = event.nativeEvent;
            if (seekable && pointerType === 'mouse' && seekWidth.current > 20) {
              setHover(Math.max(0, Math.min(1, (offsetX - 10) / (seekWidth.current - 20))));
            }
          }} onPointerLeave={() => setHover(undefined)}>
          {seekable ? <ProgressWave progress={viewPosition / duration} playing={visible && isPlaying && scrub === null}
            zoom={scrub !== null ? viewPosition / duration : hover} /> : null}
          <Slider accessibilityLabel="Posição da reprodução" accessibilityHint="Ajuste para avançar ou voltar na faixa"
            value={viewPosition} minimumValue={0} maximumValue={Math.max(duration, 1)} tapToSeek thumbSize={12}
            minimumTrackTintColor={seekable ? 'transparent' : theme.accent}
            maximumTrackTintColor={seekable ? 'transparent' : theme.border} thumbTintColor={theme.accent}
            disabled={!seekable} onSlidingStart={setScrub} onValueChange={setScrub}
            onSlidingComplete={(seconds) => { setScrub(null); void media.seek(seconds); }}
            style={styles.slider} />
        </View>
        <View style={styles.timelineLabels}>
          <Text style={[styles.time, {color: theme.muted}]}>{formatTime(seekable && hover !== undefined && scrub === null ? hover * duration : viewPosition)}</Text>
          <Text style={[styles.time, {color: theme.muted}]}>{formatTime(duration)}</Text>
        </View>
      </View> : null}
      {track?.kind === 'radio' ? <LiveWave playing={visible && isPlaying && !isLoading} /> : null}
      <View style={styles.transport}>
        {queue.length > 1 || track?.kind === 'song' ? (
          <IconButton name="backward" label="Faixa anterior" disabled={queueIndex <= 0 && repeat !== 'all' && position <= 3}
            onPress={() => void media.previous()} />
        ) : null}
        {track && track.kind !== 'radio' ? (
          <IconButton name="replay" label="Voltar 5 segundos" active disabled={!seekable} onPress={() => void media.seek(Math.max(0, position - 5))} />
        ) : null}
        <IconButton name={isPlaying ? 'pause' : media.error ? 'refresh' : 'play'}
          label={isPlaying ? 'Pausar' : media.error ? 'Tentar reproduzir novamente' : 'Reproduzir'} warm size={compact ? 50 : 64}
          disabled={!track || isLoading} onPress={() => media.toggle()} />
        {track && track.kind !== 'radio' ? (
          <IconButton name="advance" label="Avançar 5 segundos" active disabled={!seekable} onPress={() => void media.seek(Math.min(duration, position + 5))} />
        ) : null}
        {queue.length > 1 || track?.kind === 'song' ? (
          <IconButton name="forward" label="Próxima faixa" disabled={queue.length < 2 || (queueIndex + 1 >= queue.length && repeat !== 'all')}
            onPress={() => void media.next()} />
        ) : null}
      </View>
      <View style={styles.volume}>
        <Icon name="speaker" color={theme.muted} size={18} />
        <Slider accessibilityLabel="Volume do player" minimumValue={0} maximumValue={1} value={media.volume}
          minimumTrackTintColor={theme.accent} maximumTrackTintColor={theme.border} thumbTintColor={theme.accent}
          onValueChange={media.setVolume} style={{height: 36, flex: 1}} />
      </View>
      {track && track.kind !== 'radio' ? <View style={styles.transport}>
        {queue.length > 1 ? <IconButton name="shuffle" label="Aleatório" active={shuffle} onPress={() => media.setShuffle(!shuffle)} /> : null}
        {track.kind !== 'podcast' ? <IconButton name={repeat === 'one' ? 'repeatOne' : 'repeat'}
          label={repeat === 'off' ? 'Ativar repetição' : repeat === 'all' ? 'Repetir faixa atual' : 'Desativar repetição'}
          active={repeat !== 'off'}
          onPress={() => media.setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off')} /> : null}
        {track && (track.download || download) ? (
          <IconButton
            name={download?.status === 'ready' ? 'trash' : download?.status === 'downloading' || download?.status === 'queued' ? 'stop' : 'download'}
            label={download?.status === 'ready' ? 'Remover download' : download?.status === 'downloading' || download?.status === 'queued' ? 'Cancelar download' : 'Salvar neste aparelho'}
            active={download?.status === 'ready'} onPress={() => toggleDownload(track)} />
        ) : null}
      </View> : null}
      {isLoading ? <Text accessibilityLiveRegion="polite" style={{color: theme.muted, textAlign: 'center'}}>Carregando áudio…</Text> : null}
      {download?.status === 'downloading' ? (
        <Text accessibilityLiveRegion="polite" style={{color: theme.muted, textAlign: 'center'}}>
          {download.progress === null ? 'Baixando faixa…' : `Baixando faixa · ${Math.round(download.progress * 100)}%`}
        </Text>
      ) : null}
      {media.error || download?.error
        ? <Text selectable accessibilityLiveRegion="polite" style={{color: theme.danger, textAlign: 'center'}}>{media.error ?? download?.error}</Text>
        : null}
    </ScrollView>
  );
}

function Lyrics({ visible, loadLyrics }: {visible: boolean; loadLyrics: LyricLoader}) {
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
  const timed = song && lines.some((line) => line.time !== null);
  const active = timed ? getActiveLyricIndex(lines, position) : -1;

  useEffect(() => {
    if (!visible || !trackId || !song || initial) return;
    let mounted = true;
    setState('loading');
    void loadLyrics(trackId).then((value) => {
      if (!mounted) return;
      setLoaded(value);
      setState('ready');
    }, () => mounted && setState('error'));
    return () => { mounted = false; };
  }, [attempt, initial, loadLyrics, song, trackId, visible]);

  useEffect(() => {
    const y = offsets.current[active];
    if (follow && active >= 0 && y !== undefined) {
      scroll.current?.scrollTo({y: Math.max(0, y - 26), animated: !reduce});
    }
  }, [active, follow, reduce]);

  return (
    <>
      <View style={styles.paneHeader}>
        <View style={styles.shrink}>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Letra</Text>
          {lines.length > 0 && (
            <Text style={[common.body, {color: theme.muted}]}>
              {timed ? 'Sincronizada com a faixa' : track?.kind === 'preview' ? 'Letra completa · prévia sem sincronização' : 'Letra sem marcações de tempo'}
            </Text>
          )}
        </View>
        {timed && !follow ? <Action label="Acompanhar" onPress={() => setFollow(true)} secondary /> : null}
      </View>
      {lines.length > 0 ? (
        <ScrollView ref={scroll} onScrollBeginDrag={() => setFollow(false)}
          contentContainerStyle={styles.lyricList} contentInsetAdjustmentBehavior="automatic">
          {lines.map((line, index) => {
            const selected = index === active;
            return (
              <Pressable key={index} disabled={!timed || line.time === null}
                onPress={() => { if (line.time !== null) { setFollow(true); void seek(line.time); } }}
                onLayout={({nativeEvent}) => {
                  offsets.current[index] = nativeEvent.layout.y;
                  if (index === active && follow) scroll.current?.scrollTo({y: Math.max(0, nativeEvent.layout.y - 26), animated: false});
                }}
                accessibilityRole={timed && line.time !== null ? 'button' : undefined}
                accessibilityState={{selected: selected || undefined}}
                accessibilityHint={timed && line.time !== null ? `Ir para ${formatTime(line.time)}` : undefined}
                style={[styles.lyric, {backgroundColor: selected ? theme.accentSoft : 'transparent'}]}>
                <Text style={{color: selected ? theme.accent : theme.muted, fontWeight: selected ? '800' : '500', fontSize: 21, lineHeight: 29}}>
                  {line.text}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.message}>
          <Icon name="lyrics" size={32} color={theme.accent} />
          <Text style={{color: theme.muted, textAlign: 'center'}} accessibilityLiveRegion="polite">
            {!track ? 'Reproduza uma faixa para ver a letra.' : state === 'loading' ? 'Buscando letra…'
              : state === 'error' ? 'Não foi possível buscar a letra.' : 'Não há letra disponível para este áudio.'}
          </Text>
          {state === 'error' ? <Action label="Tentar novamente" onPress={() => setAttempt((value) => value + 1)} secondary /> : null}
        </View>
      )}
    </>
  );
}

function Queue() {
  const theme = usePalette();
  const {queue, queueIndex, play} = useMedia();
  return (
    <>
      <View style={styles.paneHeader}>
        <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Fila</Text>
        {queue.length > 0 ? <Text style={{color: theme.muted}}>{queue.length} {queue.length === 1 ? 'faixa' : 'faixas'}</Text> : null}
      </View>
      <FlatList data={queue}
        keyExtractor={(item, index) => `${item.id}-${index}`}
        contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: 16, paddingBottom: 12}}
        ListEmptyComponent={<Text style={[common.body, {color: theme.muted, paddingVertical: 12}]}>A fila está vazia.</Text>}
        renderItem={({item, index}) => (
          <Pressable accessibilityRole="button" accessibilityState={{selected: queueIndex === index, disabled: queueIndex === index}}
            disabled={queueIndex === index} onPress={() => void play(item, queue)}
            style={({pressed}) => [styles.queueRow, {backgroundColor: queueIndex === index ? theme.accentSoft : 'transparent', opacity: pressed ? 0.65 : 1}]}>
            <Artwork uri={item.artworkUri} headers={item.artworkHeaders} size={42} seed={item.title} icon={audioIcon(item)} />
            <View style={styles.shrink}>
              <Text style={[styles.rowTitle, {color: theme.ink}]} numberOfLines={1}>{item.title}</Text>
              {item.artist ? <Text style={{color: theme.muted, fontSize: 12}} numberOfLines={1}>{item.artist}</Text> : null}
            </View>
            {item.duration ? <Text style={[styles.time, {color: theme.muted}]}>{formatTime(item.duration)}</Text> : null}
          </Pressable>
        )} />
    </>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1, minWidth: 0},
  shrink: {flex: 1, minWidth: 0, gap: 2},
  mini: {
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, borderCurve: 'continuous',
    paddingRight: 6, flexDirection: 'row', alignItems: 'center', overflow: 'hidden',
  },
  miniMain: {flex: 1, minHeight: 57, paddingVertical: 7, paddingLeft: 8, gap: 11, alignItems: 'center', flexDirection: 'row'},
  miniLoading: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
  rowTitle: {fontSize: 14, fontWeight: '700'},
  playerHeader: {paddingHorizontal: 14, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8},
  segment: {flexDirection: 'row', padding: 3, borderRadius: 18, borderCurve: 'continuous'},
  segmentChoice: {justifyContent: 'center', alignItems: 'center', minWidth: 38, minHeight: 42, paddingHorizontal: 9, borderRadius: 15, borderCurve: 'continuous'},
  twoColumns: {flexDirection: 'row', gap: 12, paddingHorizontal: 14},
  sidePanel: {borderWidth: StyleSheet.hairlineWidth, borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden', marginHorizontal: 8},
  playbackContent: {alignItems: 'center', gap: 15, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 18},
  playbackOverview: {width: '100%', alignItems: 'center', gap: 15},
  playbackOverviewCompact: {flexDirection: 'row', gap: 12, maxWidth: 520},
  labels: {alignItems: 'center', gap: 4},
  labelsCompact: {flex: 1, minWidth: 0, alignItems: 'flex-start'},
  trackTitle: {fontSize: 25, fontWeight: '800', textAlign: 'center', letterSpacing: -0.6},
  trackTitleCompact: {fontSize: 21, textAlign: 'left'},
  recordDeck: {alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 25, borderCurve: 'continuous', overflow: 'hidden'},
  vinyl: {alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1, borderColor: '#776E80'},
  spindle: {width: 5, height: 5, borderRadius: 3, position: 'absolute'},
  armBase: {position: 'absolute', width: 22, height: 22, backgroundColor: '#ACA4B9', borderWidth: 4, borderRadius: 11},
  arm: {position: 'absolute', width: 4, backgroundColor: '#B6B0BE', borderRadius: 3, transformOrigin: 'top'},
  timeline: {width: '100%', maxWidth: 520, gap: 2},
  seekArea: {height: 38, justifyContent: 'center'},
  slider: {height: 38, width: '100%'},
  timelineLabels: {paddingHorizontal: 10, flexDirection: 'row', justifyContent: 'space-between'},
  time: {fontSize: 12, fontVariant: ['tabular-nums']},
  transport: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 9},
  volume: {flexDirection: 'row', alignItems: 'center', width: '75%', maxWidth: 260, gap: 7},
  paneHeader: {padding: 16, paddingBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 9},
  message: {alignItems: 'center', gap: 12, padding: 25},
  lyricList: {paddingHorizontal: 14, paddingBottom: 48, gap: 5},
  lyric: {borderRadius: 13, borderCurve: 'continuous', paddingVertical: 8, paddingHorizontal: 12},
  queueRow: {minHeight: 58, paddingHorizontal: 8, paddingVertical: 6, gap: 12, borderRadius: 14, flexDirection: 'row', alignItems: 'center'},
});

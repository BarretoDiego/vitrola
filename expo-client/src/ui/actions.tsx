import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Animated, BackHandler, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Album } from '../../opensubsonic';
import { loadArtistTracks } from '../data/catalog';
import { useDiscoteca } from '../data';
import { useMediaLibrary, type MediaTrack } from '../media';
import { useNav } from '../nav';
import { downloadSize } from './download-size';
import { Cover, TrackCover } from './components';
import { Artwork, Icon, IconButton, Panel, common, formatTime, usePalette, type IconName } from './primitives';
import { useReducedMotion } from './waveform';

type Collection = {
  title: string;
  subtitle?: string;
  coverArt?: string;
  albumId?: string;
  artistId?: string;
  load: () => Promise<MediaTrack[]>;
};

type Target = { kind: 'track'; track: MediaTrack } | { kind: 'collection'; collection: Collection };

type Actions = {
  /** Long-press menu for a track. */
  track: (track: MediaTrack) => void;
  /** Long-press menu for an album/playlist; tracks load only if an action needs them. */
  collection: (collection: Collection) => void;
  album: (album: Album) => void;
  info: (track: MediaTrack) => void;
  /** Short confirmation shown above the player dock. */
  notify: (message: string) => void;
};

const ActionsContext = createContext<Actions | null>(null);

export function useActions() {
  const context = useContext(ActionsContext);
  if (!context) throw new Error('ActionsProvider ausente.');
  return context;
}

type Item = { icon: IconName; label: string; run: () => void; destructive?: boolean };

export function ActionsProvider({ children }: { children: ReactNode }) {
  const media = useMediaLibrary();
  const nav = useNav();
  const { client, profile } = useDiscoteca();
  const [target, setTarget] = useState<Target | null>(null);
  const [details, setDetails] = useState<MediaTrack | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const actions = useMemo<Actions>(() => ({
    track: track => setTarget({ kind: 'track', track }),
    collection: collection => setTarget({ kind: 'collection', collection }),
    album: album => setTarget({
      kind: 'collection',
      collection: {
        title: album.name, subtitle: album.artist, coverArt: album.coverArt, albumId: album.id, artistId: album.artistId,
        load: () => client && profile ? loadArtistTracks(client, profile, [album]) : Promise.resolve([]),
      },
    }),
    info: setDetails,
    notify,
  }), [client, notify, profile]);

  const close = useCallback(() => setTarget(null), []);

  const items = useMemo<Item[]>(() => {
    if (!target) return [];
    const after = (task: () => void) => () => { close(); task(); };
    if (target.kind === 'track') {
      const { track } = target;
      const download = media.downloads[track.id];
      const downloading = download?.status === 'queued' || download?.status === 'downloading';
      const playable = !!track.source || download?.status === 'ready';
      const list: Item[] = [];
      if (playable) {
        list.push({ icon: 'playNext', label: 'Tocar a seguir', run: after(() => { media.playNext([track]); notify('Vai tocar a seguir'); }) });
        list.push({ icon: 'queueAdd', label: 'Adicionar à fila', run: after(() => { media.addToQueue([track]); notify('Adicionada à fila'); }) });
      }
      if (track.download || download) {
        list.push(download?.status === 'ready'
          ? { icon: 'trash', label: 'Remover download', destructive: true, run: after(() => confirmRemove(() => void media.removeDownload(track.id))) }
          : downloading
            ? { icon: 'stop', label: 'Cancelar download', run: after(() => void media.cancelDownload(track.id)) }
            : { icon: 'download', label: 'Baixar', run: after(() => { void media.downloadTrack(track); notify('Download iniciado'); }) });
      }
      if (track.albumId) list.push({ icon: 'album', label: 'Ir para o álbum', run: after(() => nav.go({ name: 'album', id: track.albumId!, title: track.album })) });
      if (track.artistId) list.push({ icon: 'artist', label: 'Ir para o artista', run: after(() => nav.go({ name: 'artist', id: track.artistId!, title: track.artist })) });
      list.push({ icon: 'info', label: 'Informações', run: after(() => setDetails(track)) });
      return list;
    }
    const { collection } = target;
    const withTracks = (task: (tracks: MediaTrack[]) => void, done?: string) => after(() => {
      void collection.load().then(tracks => {
        if (!tracks.length) { notify('Nenhuma faixa para reproduzir'); return; }
        task(tracks);
        if (done) notify(done);
      }, () => notify('Não foi possível carregar as faixas'));
    });
    const list: Item[] = [
      { icon: 'play', label: 'Tocar', run: withTracks(tracks => void media.play(tracks[0], tracks, { shuffle: false })) },
      { icon: 'shuffle', label: 'Aleatório', run: withTracks(tracks => void media.play(tracks[Math.floor(Math.random() * tracks.length)], tracks, { shuffle: true })) },
      { icon: 'playNext', label: 'Tocar a seguir', run: withTracks(tracks => media.playNext(tracks), 'Vai tocar a seguir') },
      { icon: 'queueAdd', label: 'Adicionar à fila', run: withTracks(tracks => media.addToQueue(tracks), 'Adicionado à fila') },
      { icon: 'download', label: 'Baixar', run: withTracks(tracks => { tracks.forEach(item => void media.downloadTrack(item)); }, 'Download iniciado') },
    ];
    if (collection.albumId) list.push({ icon: 'album', label: 'Ir para o álbum', run: after(() => nav.go({ name: 'album', id: collection.albumId!, title: collection.title })) });
    if (collection.artistId) list.push({ icon: 'artist', label: 'Ir para o artista', run: after(() => nav.go({ name: 'artist', id: collection.artistId!, title: collection.subtitle })) });
    return list;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- media/nav handlers are stable; downloads drive the label
  }, [target, media.downloads, nav.go, notify, close]);

  return (
    <ActionsContext.Provider value={actions}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={styles.toastWrap}>
          <ToastPill message={toast} />
        </View>
      ) : null}
      {target ? <Sheet target={target} items={items} close={close} /> : null}
      {details ? <Details track={details} close={() => setDetails(null)} /> : null}
    </ActionsContext.Provider>
  );
}

function ToastPill({ message }: { message: string }) {
  const theme = usePalette();
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.toast, { backgroundColor: theme.ink }]}>
      <Text style={{ color: theme.background, fontWeight: '700', fontSize: 14 }}>{message}</Text>
    </View>
  );
}

export function confirmRemove(remove: () => void) {
  Alert.alert('Remover download?', 'Você ainda pode ouvir a faixa pelo servidor quando estiver conectado.', [
    { text: 'Cancelar', style: 'cancel' }, { text: 'Remover', style: 'destructive', onPress: remove },
  ]);
}

function Sheet({ target, items, close }: { target: Target; items: Item[]; close: () => void }) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: reduce ? 0 : 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [enter, reduce]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => subscription.remove();
  }, [close]);

  const title = target.kind === 'track' ? target.track.title : target.collection.title;
  const subtitle = target.kind === 'track'
    ? [target.track.artist, target.track.album].filter(Boolean).join(' · ')
    : target.collection.subtitle;
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000A', opacity: enter }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Fechar menu" style={StyleSheet.absoluteFill} onPress={close} />
      </Animated.View>
      <View style={styles.sheetHost} pointerEvents="box-none">
        <Animated.View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border,
          transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }], opacity: enter }]}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.sheetHeader}>
              {target.kind === 'track'
                ? <TrackCover track={target.track} size={52} />
                : <Cover id={target.collection.coverArt} size={52} seed={target.collection.title} icon="album" />}
              <View style={styles.grow}>
                <Text numberOfLines={2} accessibilityRole="header" style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{title}</Text>
                {subtitle ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{subtitle}</Text> : null}
              </View>
            </View>
            <ScrollView bounces={false} style={{ maxHeight: 420 }}>
              {items.map(item => (
                <Pressable key={item.label} accessibilityRole="button" onPress={item.run}
                  style={({ pressed }) => [styles.item, { backgroundColor: pressed ? theme.elevated : 'transparent' }]}>
                  <Icon name={item.icon} size={20} color={item.destructive ? theme.danger : theme.ink} />
                  <Text style={{ color: item.destructive ? theme.danger : theme.ink, fontSize: 16, fontWeight: '600' }}>{item.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </SafeAreaView>
        </Animated.View>
      </View>
    </View>
  );
}

const metadataNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Technical metadata lives only here (long-press → Informações). */
function Details({ track, close }: { track: MediaTrack; close: () => void }) {
  const theme = usePalette();
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => subscription.remove();
  }, [close]);
  const size = downloadSize(track);
  const meta: [string, string | number | undefined][] = [
    [track.kind === 'podcast' ? 'Programa' : 'Artista', track.artist],
    ['Álbum', track.album],
    ['Ano', track.year],
    ['Gênero', track.genre],
    ['Faixa', track.trackNumber],
    ['Disco', track.discNumber],
    ['Duração', track.duration ? formatTime(track.duration) : undefined],
    ['Formato', track.codec?.toUpperCase()],
    ['Taxa de amostragem', track.samplingRate ? `${metadataNumber.format(track.samplingRate / 1000)} kHz` : undefined],
    ['Taxa de bits', track.bitRate ? `${metadataNumber.format(track.bitRate)} kbps` : undefined],
    ['Profundidade', track.bitDepth ? `${track.bitDepth} bits` : undefined],
    ['Canais de áudio', track.channelCount],
    [size?.startsWith('≈') ? 'Tamanho estimado' : 'Tamanho', size],
  ];
  const rows = meta.filter(([, value]) => value !== undefined && value !== '');
  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={styles.details}>
        <View style={styles.detailsHeader}>
          <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flex: 1 }]}>
            {track.kind === 'podcast' ? 'Informações do episódio' : 'Informações da faixa'}
          </Text>
          <IconButton name="close" label="Fechar informações" onPress={close} />
        </View>
        <View style={styles.detailsHero}>
          <Artwork size={96} uri={track.artworkUri} headers={track.artworkHeaders} seed={track.title} />
          <Text selectable numberOfLines={4} style={[common.title, { color: theme.ink, flex: 1, fontSize: 24 }]}>{track.title}</Text>
        </View>
        {rows.length ? (
          <Panel>
            {rows.map(([label, value]) => (
              <View key={label} style={styles.detailsRow}>
                <Text style={[common.body, { color: theme.muted, flex: 1 }]}>{label}</Text>
                <Text selectable style={[common.body, { color: theme.ink, fontWeight: '700', maxWidth: '60%', textAlign: 'right' }]}>{value}</Text>
              </View>
            ))}
          </Panel>
        ) : <Text style={[common.body, { color: theme.muted }]}>O servidor ainda não informou detalhes para este áudio.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0, gap: 2 },
  toastWrap: { position: 'absolute', left: 0, right: 0, bottom: 150, alignItems: 'center' },
  toast: { paddingHorizontal: 18, minHeight: 44, borderRadius: 22, justifyContent: 'center' },
  sheetHost: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0, paddingTop: 8 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  item: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20 },
  details: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 16, gap: 14 },
  detailsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailsHero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  detailsRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});

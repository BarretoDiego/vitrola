import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Animated, BackHandler, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Album, Artist } from '../../opensubsonic';
import { byYear, loadArtistTracks, usePlaylists } from '../data/catalog';
import { useDiscoteca } from '../data';
import { useMediaLibrary, type MediaTrack } from '../media';
import { useNav } from '../nav';
import { downloadSize } from './download-size';
import { Cover, TrackCover } from './components';
import { hapticLight, hapticSelection, hapticSuccess, hapticWarning } from './haptics';
import { Action, Artwork, Icon, IconButton, Panel, common, formatTime, usePalette, type IconName } from './primitives';
import { useReducedMotion } from './waveform';

type Collection = {
  title: string;
  subtitle?: string;
  coverArt?: string;
  albumId?: string;
  artistId?: string;
  playlistId?: string;
  roundCover?: boolean;
  icon?: IconName;
  load: () => Promise<MediaTrack[]>;
};

type Target = { kind: 'track'; track: MediaTrack } | { kind: 'collection'; collection: Collection };

type Actions = {
  /** Long-press menu for a track. */
  track: (track: MediaTrack) => void;
  /** Long-press menu for an album/playlist/artist; tracks load only if an action needs them. */
  collection: (collection: Collection) => void;
  album: (album: Album) => void;
  artist: (artist: Artist, albums?: readonly Album[]) => void;
  /** Opens the playlist picker modal for one or more tracks. */
  addToPlaylist: (tracks: readonly MediaTrack[]) => void;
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

type Item = { icon: IconName; label: string; run: () => void; destructive?: boolean; accentCoral?: boolean; active?: boolean };

export function ActionsProvider({ children }: { children: ReactNode }) {
  const media = useMediaLibrary();
  const nav = useNav();
  const {
    client, profile, isStarred, getRating, toggleStar, toggleDislike, setTrackRating,
    isPinned, togglePin, pins, annotationVersion,
  } = useDiscoteca();
  const [target, setTarget] = useState<Target | null>(null);
  const [details, setDetails] = useState<MediaTrack | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<readonly MediaTrack[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const addToPlaylist = useCallback((tracks: readonly MediaTrack[]) => {
    const valid = tracks.filter((t) => Boolean(t.mediaId) && (t.kind === undefined || t.kind === 'song'));
    if (!valid.length) {
      notify('Nenhuma música válida para adicionar à playlist');
      return;
    }
    setPlaylistTracks(valid);
  }, [notify]);

  const actions = useMemo<Actions>(() => ({
    track: track => setTarget({ kind: 'track', track }),
    collection: collection => setTarget({ kind: 'collection', collection }),
    album: album => setTarget({
      kind: 'collection',
      collection: {
        title: album.name, subtitle: album.artist, coverArt: album.coverArt, albumId: album.id, artistId: album.artistId, icon: 'album',
        load: () => client && profile ? loadArtistTracks(client, profile, [album]) : Promise.resolve([]),
      },
    }),
    artist: (artist, preloadedAlbums) => setTarget({
      kind: 'collection',
      collection: {
        title: artist.name,
        subtitle: artist.albumCount ? `${artist.albumCount} ${artist.albumCount === 1 ? 'álbum' : 'álbuns'}` : 'Artista',
        coverArt: artist.coverArt,
        artistId: artist.id,
        roundCover: true,
        icon: 'artist',
        load: async () => {
          if (!client || !profile) return [];
          const albums = preloadedAlbums?.length
            ? preloadedAlbums
            : [...((await client.getArtist(artist.id)).album ?? [])].sort(byYear);
          if (!albums.length) return [];
          return loadArtistTracks(client, profile, albums);
        },
      },
    }),
    addToPlaylist,
    info: setDetails,
    notify,
  }), [addToPlaylist, client, notify, profile]);

  const close = useCallback(() => setTarget(null), []);

  const items = useMemo<Item[]>(() => {
    if (!target) return [];
    const after = (task: () => void) => () => { close(); task(); };
    if (target.kind === 'track') {
      const { track } = target;
      const download = media.downloads[track.id];
      const downloading = download?.status === 'queued' || download?.status === 'downloading';
      const playable = !!track.source || download?.status === 'ready';
      const isSong = Boolean(track.mediaId && (track.kind === undefined || track.kind === 'song'));
      const starred = isSong && isStarred(track);
      const disliked = isSong && getRating(track) === 1;
      const list: Item[] = [];

      // Like / Remove like
      if (isSong) {
        list.push({
          icon: starred ? 'heartFill' : 'heart',
          label: starred ? 'Remover curtida' : 'Curtir',
          accentCoral: starred,
          run: after(() => {
            if (!starred) hapticSuccess();
            else hapticLight();
            void toggleStar(track).then((result) => {
              if (!result.ok) {
                hapticWarning();
                notify(result.error ?? 'Não foi possível salvar a curtida.');
              } else {
                notify(result.starred ? 'Adicionada às curtidas' : 'Removida das curtidas');
              }
            });
          }),
        });
        list.push({
          icon: 'thumbsDown',
          label: disliked ? 'Desfazer "Sugerir menos"' : 'Sugerir menos',
          active: disliked,
          run: after(() => {
            hapticLight();
            void toggleDislike(track).then((result) => {
              if (!result.ok) {
                hapticWarning();
                notify(result.error ?? 'Não foi possível atualizar a preferência.');
              } else {
                notify(result.rating === 1 ? 'Marcada para sugerir menos' : 'Preferência removida');
              }
            });
          }),
        });
      }

      if (playable) {
        list.push({ icon: 'playNext', label: 'Tocar a seguir', run: after(() => { hapticLight(); media.playNext([track]); notify('Vai tocar a seguir'); }) });
        list.push({ icon: 'queueAdd', label: 'Tocar por último', run: after(() => { hapticLight(); media.addToQueue([track]); notify('Adicionada ao fim da fila'); }) });
      }
      if (isSong && client) {
        list.push({
          icon: 'radio',
          label: 'Criar rádio da faixa',
          run: after(() => {
            hapticLight();
            notify('Montando rádio…');
            void media.startRadio({ kind: 'track', track }).then((ok) => {
              if (!ok) notify('Não foi possível encontrar faixas similares');
            });
          }),
        });
        list.push({
          icon: 'playlist',
          label: 'Adicionar à playlist',
          run: after(() => {
            hapticLight();
            setPlaylistTracks([track]);
          }),
        });
      }
      if (track.download || download) {
        list.push(download?.status === 'ready'
          ? { icon: 'trash', label: 'Remover download', destructive: true, run: after(() => confirmRemove(() => void media.removeDownload(track.id))) }
          : downloading
            ? { icon: 'stop', label: 'Cancelar download', run: after(() => void media.cancelDownload(track.id)) }
            : { icon: 'download', label: 'Baixar', run: after(() => { hapticLight(); void media.downloadTrack(track); notify('Download iniciado'); }) });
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

    const pinMeta = collection.albumId
      ? { kind: 'album' as const, id: collection.albumId }
      : collection.playlistId
        ? { kind: 'playlist' as const, id: collection.playlistId }
        : collection.artistId && collection.roundCover
          ? { kind: 'artist' as const, id: collection.artistId }
          : null;
    const pinned = pinMeta ? isPinned(pinMeta.kind, pinMeta.id) : false;

    const list: Item[] = [
      { icon: 'play', label: 'Tocar', run: withTracks(tracks => { hapticLight(); void media.play(tracks[0], tracks, { shuffle: false }); }) },
      { icon: 'shuffle', label: 'Aleatório', run: withTracks(tracks => { hapticLight(); void media.play(tracks[Math.floor(Math.random() * tracks.length)], tracks, { shuffle: true }); }) },
      { icon: 'playNext', label: 'Tocar a seguir', run: withTracks(tracks => { hapticLight(); media.playNext(tracks); }, 'Vai tocar a seguir') },
      { icon: 'queueAdd', label: 'Tocar por último', run: withTracks(tracks => { hapticLight(); media.addToQueue(tracks); }, 'Adicionado ao fim da fila') },
    ];

    if (collection.artistId && collection.roundCover && client) {
      list.push({
        icon: 'radio',
        label: 'Criar rádio do artista',
        run: after(() => {
          hapticLight();
          notify('Montando rádio…');
          void media.startRadio({ kind: 'artist', artistId: collection.artistId!, artistName: collection.title }).then((ok) => {
            if (!ok) notify('Não foi possível montar rádio para este artista');
          });
        }),
      });
    }

    if (client) {
      list.push({
        icon: 'playlist',
        label: 'Adicionar à playlist',
        run: withTracks((tracks) => {
          hapticLight();
          addToPlaylist(tracks);
        }),
      });
    }

    if (pinMeta) {
      list.push({
        icon: pinned ? 'pinFill' : 'pin',
        label: pinned ? 'Desafixar' : 'Fixar no Início',
        active: pinned,
        run: after(() => {
          hapticSelection();
          const added = togglePin({
            kind: pinMeta.kind,
            id: pinMeta.id,
            title: collection.title,
            subtitle: collection.subtitle,
            coverArt: collection.coverArt,
          });
          notify(added ? 'Fixado no Início e Biblioteca' : 'Removido dos fixados');
        }),
      });
    }

    list.push({ icon: 'download', label: 'Baixar', run: withTracks(tracks => { hapticLight(); tracks.forEach(item => void media.downloadTrack(item)); }, 'Download iniciado') });

    if (collection.albumId) list.push({ icon: 'album', label: 'Ir para o álbum', run: after(() => nav.go({ name: 'album', id: collection.albumId!, title: collection.title })) });
    if (collection.artistId && !collection.roundCover) {
      list.push({ icon: 'artist', label: 'Ir para o artista', run: after(() => nav.go({ name: 'artist', id: collection.artistId!, title: collection.subtitle })) });
    } else if (collection.artistId && collection.roundCover) {
      list.push({ icon: 'artist', label: 'Ir para o artista', run: after(() => nav.go({ name: 'artist', id: collection.artistId!, title: collection.title, coverArt: collection.coverArt })) });
    }
    return list;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- media/nav handlers are stable; downloads, pins & annotationVersion drive labels
  }, [target, media.downloads, nav.go, notify, close, isStarred, getRating, toggleStar, toggleDislike, isPinned, togglePin, pins, annotationVersion, client, addToPlaylist]);

  const handleRateTrack = useCallback((track: MediaTrack, rating: number) => {
    const current = getRating(track);
    const next = current === rating ? 0 : rating;
    hapticSelection();
    void setTrackRating(track, next).then((result) => {
      if (!result.ok) {
        hapticWarning();
        notify(result.error ?? 'Não foi possível salvar a avaliação.');
      } else {
        notify(next === 0 ? 'Avaliação removida' : `Avaliado com ${next} ${next === 1 ? 'estrela' : 'estrelas'}`);
      }
    });
  }, [getRating, notify, setTrackRating]);

  return (
    <ActionsContext.Provider value={actions}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={styles.toastWrap}>
          <ToastPill message={toast} />
        </View>
      ) : null}
      {target ? (
        <Sheet
          target={target}
          items={items}
          rating={target.kind === 'track' && target.track.mediaId && (target.track.kind === undefined || target.track.kind === 'song')
            ? getRating(target.track)
            : null}
          onRate={target.kind === 'track' ? (value) => handleRateTrack(target.track, value) : undefined}
          close={close}
        />
      ) : null}
      {playlistTracks ? (
        <PlaylistPickerModal
          tracks={playlistTracks}
          onClose={() => setPlaylistTracks(null)}
          notify={notify}
        />
      ) : null}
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

function Sheet({
  target,
  items,
  rating,
  onRate,
  close,
}: {
  target: Target;
  items: Item[];
  rating: number | null;
  onRate?: (stars: number) => void;
  close: () => void;
}) {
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
                : <Cover id={target.collection.coverArt} size={52} seed={target.collection.title} icon={target.collection.icon ?? 'album'} round={target.collection.roundCover} />}
              <View style={styles.grow}>
                <Text numberOfLines={2} accessibilityRole="header" style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{title}</Text>
                {subtitle ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{subtitle}</Text> : null}
              </View>
            </View>
            {rating !== null && onRate ? (
              <View style={[styles.ratingRow, { borderColor: theme.border }]}>
                <Text style={{ color: theme.muted, fontSize: 13, fontWeight: '700' }}>Avaliação</Text>
                <View style={styles.stars}>
                  {[1, 2, 3, 4, 5].map((star) => {
                    const filled = rating >= star;
                    return (
                      <Pressable
                        key={star}
                        accessibilityRole="button"
                        accessibilityLabel={`Avaliar com ${star} ${star === 1 ? 'estrela' : 'estrelas'}`}
                        accessibilityState={{ selected: filled }}
                        onPress={() => onRate(star)}
                        style={({ pressed }) => [styles.starBtn, { opacity: pressed ? 0.65 : 1 }]}
                      >
                        <Icon name={filled ? 'starFill' : 'star'} size={22} color={filled ? theme.accent : theme.muted} />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
            <ScrollView bounces={false} style={{ maxHeight: 420 }}>
              {items.map(item => {
                const tint = item.destructive ? theme.danger : item.accentCoral ? theme.coral : item.active ? theme.accent : theme.ink;
                return (
                  <Pressable key={item.label} accessibilityRole="button" onPress={item.run}
                    style={({ pressed }) => [styles.item, { backgroundColor: pressed ? theme.elevated : 'transparent' }]}>
                    <Icon name={item.icon} size={20} color={tint} />
                    <Text style={{ color: item.destructive ? theme.danger : item.active ? theme.accent : theme.ink, fontSize: 16, fontWeight: '600' }}>{item.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </SafeAreaView>
        </Animated.View>
      </View>
    </View>
  );
}

function PlaylistPickerModal({
  tracks,
  onClose,
  notify,
}: {
  tracks: readonly MediaTrack[];
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const theme = usePalette();
  const { createPlaylist, addSongsToPlaylist } = useDiscoteca();
  const playlists = usePlaylists();
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const songIds = useMemo(
    () => tracks.map((t) => t.mediaId).filter((id): id is string => Boolean(id)),
    [tracks],
  );

  const handleSelect = async (playlistId: string, name: string) => {
    if (busy || !songIds.length) return;
    setBusy(true);
    try {
      await addSongsToPlaylist(playlistId, songIds);
      hapticSuccess();
      notify(songIds.length === 1 ? `Adicionada a "${name}"` : `${songIds.length} faixas adicionadas a "${name}"`);
      onClose();
    } catch (err) {
      hapticWarning();
      notify(err instanceof Error ? err.message : 'Não foi possível adicionar à playlist');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (busy || !trimmed) return;
    setBusy(true);
    try {
      await createPlaylist(trimmed, songIds);
      hapticSuccess();
      notify(`Playlist "${trimmed}" criada`);
      onClose();
    } catch (err) {
      hapticWarning();
      notify(err instanceof Error ? err.message : 'Não foi possível criar a playlist');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]} accessibilityViewIsModal>
      <View style={styles.detailsHeader}>
        <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flex: 1, paddingLeft: 16 }]}>
          Adicionar à playlist
        </Text>
        <IconButton name="close" label="Fechar" onPress={onClose} />
      </View>
      <ScrollView contentContainerStyle={styles.pickerContent} keyboardShouldPersistTaps="handled">
        <Panel>
          <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 15 }}>Nova playlist</Text>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="Nome da playlist"
            placeholderTextColor={theme.muted}
            accessibilityLabel="Nome da nova playlist"
            style={[styles.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.ink }]}
          />
          <Action
            label={busy ? 'Salvando…' : 'Criar e adicionar'}
            icon="plus"
            disabled={busy || !newName.trim()}
            onPress={() => void handleCreate()}
          />
        </Panel>

        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: '700', paddingHorizontal: 4 }}>
            Suas playlists
          </Text>
          {(playlists.data ?? []).map((playlist) => (
            <Pressable
              key={playlist.id}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleSelect(playlist.id, playlist.name)}
              style={({ pressed }) => [
                styles.pickerRow,
                { backgroundColor: pressed ? theme.elevated : theme.surface, borderColor: theme.border, opacity: busy ? 0.6 : 1 },
              ]}
            >
              <Cover id={playlist.coverArt} size={46} seed={playlist.name} icon="playlist" />
              <View style={styles.grow}>
                <Text numberOfLines={1} style={{ color: theme.ink, fontWeight: '700', fontSize: 15 }}>{playlist.name}</Text>
                <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>
                  {playlist.songCount} {playlist.songCount === 1 ? 'faixa' : 'faixas'}
                </Text>
              </View>
              <Icon name="plus" size={18} color={theme.accent} />
            </Pressable>
          ))}
          {!playlists.loading && !(playlists.data?.length) ? (
            <Text style={[common.body, { color: theme.muted, padding: 8 }]}>
              Você ainda não tem playlists. Crie uma acima.
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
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
    ['Compositor', track.displayComposer],
    ['Ano', track.year],
    ['Gênero', track.genre],
    ['BPM', track.bpm],
    ['Reproduções', track.playCount && track.playCount > 0 ? track.playCount : undefined],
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
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stars: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  starBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  item: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20 },
  details: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 16, gap: 14 },
  detailsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6, paddingRight: 8 },
  detailsHero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  detailsRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pickerContent: { padding: 16, gap: 16, maxWidth: 620, width: '100%', alignSelf: 'center' },
  input: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
});

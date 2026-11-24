import { useCallback, useMemo, type ReactNode } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useAlbum, usePlaylist } from '../../data/catalog';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type Route } from '../../nav';
import { useActions } from '../actions';
import { collectionDownloadSize } from '../download-size';
import { Cover, ErrorMessage, Header, Message, RowSkeletons, TrackRow, minTarget, pagePadding, useWide } from '../components';
import { Icon, IconButton, common, usePalette, type IconName } from '../primitives';

type Row = { type: 'disc'; id: string; disc: number } | { type: 'track'; id: string; track: MediaTrack; number: number };

export function formatTotal(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`;
}

export function PlayButtons({ tracks, disabled }: { tracks: MediaTrack[]; disabled?: boolean }) {
  const theme = usePalette();
  const { play } = useMediaLibrary();
  const off = disabled || !tracks.length;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Tocar" accessibilityState={{ disabled: off }} disabled={off}
        onPress={() => void play(tracks[0], tracks, { shuffle: false })}
        style={({ pressed }) => [styles.playButton, { backgroundColor: theme.accent, opacity: off ? 0.45 : pressed ? 0.8 : 1 }]}>
        <Icon name="play" size={18} color={theme.accentInk} />
        <Text style={{ color: theme.accentInk, fontWeight: '800', fontSize: 16 }}>Tocar</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Aleatório" accessibilityState={{ disabled: off }} disabled={off}
        onPress={() => void play(tracks[Math.floor(Math.random() * tracks.length)], tracks, { shuffle: true })}
        style={({ pressed }) => [styles.playButton, { backgroundColor: theme.elevated, opacity: off ? 0.45 : pressed ? 0.8 : 1 }]}>
        <Icon name="shuffle" size={18} color={theme.ink} />
        <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>Aleatório</Text>
      </Pressable>
    </>
  );
}

export function DownloadAll({ tracks }: { tracks: MediaTrack[] }) {
  const { downloads, downloadTrack, removeDownload, cancelDownload } = useMediaLibrary();
  const downloadable = tracks.filter(track => track.download);
  const ready = downloadable.filter(track => downloads[track.id]?.status === 'ready').length;
  const busy = downloadable.filter(track => ['queued', 'downloading'].includes(downloads[track.id]?.status ?? '')).length;
  const done = downloadable.length > 0 && ready === downloadable.length;
  const label = done ? 'Remover downloads' : busy ? 'Cancelar downloads' : 'Baixar';
  const press = () => {
    if (done) {
      Alert.alert('Remover downloads?', 'Você ainda pode ouvir pelo servidor quando estiver conectado.', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Remover', style: 'destructive', onPress: () => downloadable.forEach(track => void removeDownload(track.id)) },
      ]);
    } else if (busy) downloadable.forEach(track => void cancelDownload(track.id));
    else downloadable.forEach(track => { if (downloads[track.id]?.status !== 'ready') void downloadTrack(track); });
  };
  if (!downloadable.length) return null;
  return <IconButton name={done ? 'downloaded' : busy ? 'stop' : 'download'} label={label} active={done} onPress={press} />;
}

/** Album/playlist page: cover, Tocar/Aleatório, numbered or illustrated rows. One tap queues the whole list. */
export function CollectionScreen({ title, subtitle, onSubtitle, meta, coverArt, icon, tracks, loading, error, retry, numbered, menu }: {
  title?: string; subtitle?: string; onSubtitle?: () => void; meta?: string; coverArt?: string; icon: IconName;
  tracks: MediaTrack[]; loading: boolean; error: string | null; retry: () => void; numbered?: boolean;
  menu?: { albumId?: string; artistId?: string };
}) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const wide = useWide();
  const { width } = useWindowDimensions();
  const { downloads, track: now, play } = useMediaLibrary();
  const art = Math.min(wide ? 240 : 300, width - pagePadding * 2 - (wide ? 200 : 0));
  const discs = useMemo(() => new Set(tracks.map(track => track.discNumber ?? 1)).size, [tracks]);

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    let disc = 0;
    tracks.forEach((track, index) => {
      const current = track.discNumber ?? 1;
      if (numbered && discs > 1 && current !== disc) {
        disc = current;
        list.push({ type: 'disc', id: `disc-${current}`, disc: current });
      }
      list.push({ type: 'track', id: `${index}-${track.id}`, track, number: numbered ? track.trackNumber ?? index + 1 : index + 1 });
    });
    return list;
  }, [discs, numbered, tracks]);

  const playTrack = useCallback((track: MediaTrack) => void play(track, tracks), [play, tracks]);
  const renderItem = useCallback(({ item }: { item: Row }) => item.type === 'disc'
    ? <Text accessibilityRole="header" style={[styles.disc, { color: theme.muted }]}>Disco {item.disc}</Text>
    : <TrackRow track={item.track} number={numbered ? item.number : undefined} current={now?.id === item.track.id}
        download={downloads[item.track.id]} onPress={playTrack} onMore={actions.track}
        subtitle={numbered ? (item.track.artist && item.track.artist !== subtitle ? item.track.artist : '') : undefined} />,
  [actions.track, downloads, now?.id, numbered, playTrack, subtitle, theme.muted]);

  const stats = [meta, tracks.length ? `${tracks.length} ${tracks.length === 1 ? 'faixa' : 'faixas'}` : undefined,
    tracks.length ? formatTotal(tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0)) : undefined,
    collectionDownloadSize(tracks)].filter(Boolean).join(' · ');

  const header: ReactNode = (
    <View style={styles.head}>
      <View style={wide ? styles.headWide : styles.headCenter}>
        <Cover id={coverArt} size={art} seed={title ?? ''} icon={icon} />
        <View style={[styles.headText, wide && { flex: 1, alignItems: 'flex-start' }]}>
          <Text accessibilityRole="header" style={[common.title, { color: theme.ink, textAlign: wide ? 'left' : 'center', fontSize: 26, lineHeight: 31 }]}>{title}</Text>
          {subtitle ? (onSubtitle ? (
            <Pressable accessibilityRole="link" accessibilityLabel={`Ir para ${subtitle}`} onPress={onSubtitle} style={styles.subtitleLink}>
              <Text numberOfLines={1} style={{ color: theme.accent, fontWeight: '700', fontSize: 16 }}>{subtitle}</Text>
            </Pressable>
          ) : <Text numberOfLines={2} style={{ color: theme.muted, fontSize: 15 }}>{subtitle}</Text>) : null}
          {stats ? <Text style={{ color: theme.muted, fontSize: 13, textAlign: wide ? 'left' : 'center' }}>{stats}</Text> : null}
        </View>
      </View>
      <View style={styles.buttons}>
        <PlayButtons tracks={tracks} disabled={loading} />
        <DownloadAll tracks={tracks} />
      </View>
    </View>
  );

  return (
    <View style={styles.fill}>
      <Header onBack={nav.pop} right={tracks.length || menu ? (
        <IconButton name="dots" label="Mais opções" onPress={() => actions.collection({
          title: title ?? '', subtitle, coverArt, albumId: menu?.albumId, artistId: menu?.artistId, load: () => Promise.resolve(tracks),
        })} />
      ) : undefined} />
      <FlatList data={rows} keyExtractor={row => row.id} renderItem={renderItem} ListHeaderComponent={header}
        extraData={downloads} contentContainerStyle={{ paddingBottom: 24 }}
        initialNumToRender={14} maxToRenderPerBatch={14} windowSize={9} removeClippedSubviews
        ListEmptyComponent={loading ? <RowSkeletons count={8} /> : error ? <ErrorMessage error={error} retry={retry} />
          : <Message icon={icon} title="Nenhuma faixa" detail="Esta lista está vazia." />} />
    </View>
  );
}

export function AlbumScreen({ route }: { route: Extract<Route, { name: 'album' }> }) {
  const nav = useNav();
  const query = useAlbum(route.id);
  const album = query.data?.album;
  const artistId = album?.artistId;
  const detail = [album?.year, album?.genre].filter(Boolean).join(' · ');
  return (
    <CollectionScreen title={album?.name ?? route.title} subtitle={album?.artist ?? route.subtitle} meta={detail || undefined}
      onSubtitle={artistId ? () => nav.push({ name: 'artist', id: artistId, title: album?.artist }) : undefined}
      coverArt={album?.coverArt ?? route.coverArt} icon="album" tracks={query.data?.tracks ?? []} numbered
      loading={query.loading} error={query.error} retry={query.reload} menu={{ albumId: route.id, artistId }} />
  );
}

export function PlaylistScreen({ route }: { route: Extract<Route, { name: 'playlist' }> }) {
  const query = usePlaylist(route.id);
  const playlist = query.data?.playlist;
  return (
    <CollectionScreen title={playlist?.name ?? route.title} subtitle={playlist?.comment || 'Playlist'}
      coverArt={playlist?.coverArt ?? route.coverArt} icon="playlist" tracks={query.data?.tracks ?? []}
      loading={query.loading} error={query.error} retry={query.reload} />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { paddingHorizontal: pagePadding, paddingBottom: 12, gap: 16 },
  headCenter: { alignItems: 'center', gap: 16 },
  headWide: { flexDirection: 'row', alignItems: 'flex-end', gap: 20 },
  headText: { alignItems: 'center', gap: 4, alignSelf: 'stretch' },
  subtitleLink: { minHeight: minTarget, justifyContent: 'center' },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  playButton: { flex: 1, minHeight: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  disc: { paddingHorizontal: pagePadding, paddingTop: 14, paddingBottom: 4, fontSize: 13, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' },
});

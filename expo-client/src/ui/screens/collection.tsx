import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert, BackHandler, FlatList, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDiscoteca } from '../../data';
import { useAlbum, usePlaylist } from '../../data/catalog';
import { sortTracks, type TrackSort } from '../../data/track-sorting';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type Route } from '../../nav';
import { useActions } from '../actions';
import { collectionDownloadSize } from '../download-size';
import {
  Cover, ErrorMessage, Header, Message, QuickFilterBar, RowSkeletons, TrackRow, TrackSortBar,
  filterTracksLocally, minTarget, pagePadding, useWide,
} from '../components';
import { hapticLight, hapticSuccess, hapticWarning } from '../haptics';
import { Action, Icon, IconButton, Panel, common, usePalette, type IconName } from '../primitives';

type Row =
  | { type: 'disc'; id: string; disc: number }
  | { type: 'track'; id: string; track: MediaTrack; number: number; originalIndex: number };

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
export function CollectionScreen({
  title, subtitle, onSubtitle, meta, coverArt, icon, tracks, loading, error, retry, numbered, menu, sort, onSortChange,
  filterable, extraHeaderControls, onRemoveTrack,
}: {
  title?: string; subtitle?: string; onSubtitle?: () => void; meta?: string; coverArt?: string; icon: IconName;
  tracks: MediaTrack[]; loading: boolean; error: string | null; retry: () => void; numbered?: boolean;
  menu?: { albumId?: string; artistId?: string; playlistId?: string };
  sort?: TrackSort;
  onSortChange?: (next: TrackSort) => void;
  filterable?: boolean;
  extraHeaderControls?: ReactNode;
  onRemoveTrack?: (track: MediaTrack, originalIndex: number) => void;
}) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const wide = useWide();
  const { width } = useWindowDimensions();
  const { isStarred, annotationVersion } = useDiscoteca();
  const { downloads, track: now, play } = useMediaLibrary();
  const art = Math.min(wide ? 240 : 300, width - pagePadding * 2 - (wide ? 200 : 0));
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  // Map track reference -> original index in playlist before sort/filter
  const originalIndexMap = useMemo(() => {
    const map = new Map<MediaTrack, number>();
    tracks.forEach((t, idx) => map.set(t, idx));
    return map;
  }, [tracks]);

  const sortedTracks = useMemo(
    () => (sort ? sortTracks(tracks, sort, { isStarred }) : tracks),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- annotationVersion invalidates live starred overlay
    [annotationVersion, isStarred, sort, tracks],
  );
  const displayedTracks = useMemo(
    () => (filterable ? filterTracksLocally(sortedTracks, filterQuery) : sortedTracks),
    [filterQuery, filterable, sortedTracks],
  );
  const discs = useMemo(() => new Set(displayedTracks.map(track => track.discNumber ?? 1)).size, [displayedTracks]);

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    let disc = 0;
    displayedTracks.forEach((track, index) => {
      const current = track.discNumber ?? 1;
      if (numbered && discs > 1 && current !== disc) {
        disc = current;
        list.push({ type: 'disc', id: `disc-${current}`, disc: current });
      }
      list.push({
        type: 'track',
        id: `${index}-${track.id}`,
        track,
        number: numbered ? track.trackNumber ?? index + 1 : index + 1,
        originalIndex: originalIndexMap.get(track) ?? index,
      });
    });
    return list;
  }, [discs, displayedTracks, numbered, originalIndexMap]);

  const playTrack = useCallback((track: MediaTrack) => void play(track, displayedTracks), [displayedTracks, play]);
  const renderItem = useCallback(({ item }: { item: Row }) => {
    if (item.type === 'disc') {
      return <Text accessibilityRole="header" style={[styles.disc, { color: theme.muted }]}>Disco {item.disc}</Text>;
    }
    return (
      <View style={styles.trackWithRemove}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TrackRow
            track={item.track}
            number={numbered ? item.number : undefined}
            current={now?.id === item.track.id}
            download={downloads[item.track.id]}
            onPress={playTrack}
            onMore={actions.track}
            subtitle={numbered ? (item.track.artist && item.track.artist !== subtitle ? item.track.artist : '') : undefined}
          />
        </View>
        {onRemoveTrack ? (
          <IconButton
            name="trash"
            label={`Remover ${item.track.title} da playlist`}
            size={38}
            color={theme.muted}
            onPress={() => onRemoveTrack(item.track, item.originalIndex)}
          />
        ) : null}
      </View>
    );
  }, [actions.track, downloads, now?.id, numbered, onRemoveTrack, playTrack, subtitle, theme.muted]);

  const extraData = useMemo(() => ({ downloads, annotationVersion }), [downloads, annotationVersion]);

  const stats = [meta, displayedTracks.length ? `${displayedTracks.length} ${displayedTracks.length === 1 ? 'faixa' : 'faixas'}` : undefined,
    displayedTracks.length ? formatTotal(displayedTracks.reduce((sum, track) => sum + (track.duration ?? 0), 0)) : undefined,
    collectionDownloadSize(displayedTracks)].filter(Boolean).join(' · ');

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
        <PlayButtons tracks={displayedTracks} disabled={loading} />
        <DownloadAll tracks={displayedTracks} />
      </View>
      {extraHeaderControls}
      {filterable && tracks.length > 1 ? (
        <View style={{ marginHorizontal: -pagePadding }}>
          <QuickFilterBar
            query={filterQuery}
            onChange={setFilterQuery}
            open={filterOpen}
            onToggle={() => setFilterOpen((v) => !v)}
            placeholder="Filtrar faixas da playlist…"
            count={displayedTracks.length}
            total={tracks.length}
          />
        </View>
      ) : null}
      {sort && onSortChange && tracks.length > 1 ? (
        <View style={{ marginHorizontal: -pagePadding }}>
          <TrackSortBar sort={sort} onChange={onSortChange} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.fill}>
      <Header onBack={nav.pop} right={displayedTracks.length || menu ? (
        <IconButton name="dots" label="Mais opções" onPress={() => actions.collection({
          title: title ?? '',
          subtitle,
          coverArt,
          albumId: menu?.albumId,
          artistId: menu?.artistId,
          playlistId: menu?.playlistId,
          icon,
          load: () => Promise.resolve(displayedTracks),
        })} />
      ) : undefined} />
      <FlatList data={rows} keyExtractor={row => row.id} renderItem={renderItem} ListHeaderComponent={header}
        extraData={extraData} contentContainerStyle={{ paddingBottom: 24 }}
        initialNumToRender={14} maxToRenderPerBatch={14} windowSize={9} removeClippedSubviews
        ListEmptyComponent={loading ? <RowSkeletons count={8} /> : error ? <ErrorMessage error={error} retry={retry} />
          : filterQuery.trim()
            ? <Message icon="search" title="Sem resultados no filtro" detail="Limpe o filtro para ver todas as faixas." />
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
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { renamePlaylist, deletePlaylist, removeSongFromPlaylist } = useDiscoteca();
  const query = usePlaylist(route.id);
  const playlist = query.data?.playlist;

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!renaming) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setRenaming(false);
      return true;
    });
    return () => sub.remove();
  }, [renaming]);

  const openRename = () => {
    hapticLight();
    setNameDraft(playlist?.name ?? route.title ?? '');
    setCommentDraft(playlist?.comment ?? '');
    setRenaming(true);
  };

  const handleRename = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await renamePlaylist(route.id, trimmed, commentDraft.trim() || undefined);
      hapticSuccess();
      setRenaming(false);
      actions.notify('Playlist atualizada');
      query.reload();
    } catch (err) {
      hapticWarning();
      actions.notify(err instanceof Error ? err.message : 'Não foi possível renomear a playlist');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      'Excluir playlist?',
      `A playlist "${playlist?.name ?? route.title ?? 'Playlist'}" será removida do servidor.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Excluir',
          style: 'destructive',
          onPress: () => {
            void deletePlaylist(route.id).then(
              () => {
                hapticSuccess();
                actions.notify('Playlist excluída');
                nav.pop();
              },
              (err) => {
                hapticWarning();
                actions.notify(err instanceof Error ? err.message : 'Não foi possível excluir a playlist');
              },
            );
          },
        },
      ],
    );
  };

  const handleRemoveTrack = useCallback((track: MediaTrack, originalIndex: number) => {
    Alert.alert('Remover da playlist?', `Remover "${track.title}" desta playlist?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: () => {
          void removeSongFromPlaylist(route.id, originalIndex).then(
            () => {
              hapticSuccess();
              actions.notify('Faixa removida da playlist');
              query.reload();
            },
            (err) => {
              hapticWarning();
              actions.notify(err instanceof Error ? err.message : 'Não foi possível remover a faixa');
            },
          );
        },
      },
    ]);
  }, [actions, query, removeSongFromPlaylist, route.id]);

  return (
    <View style={styles.fill}>
      <CollectionScreen
        title={playlist?.name ?? route.title}
        subtitle={playlist?.comment || 'Playlist'}
        coverArt={playlist?.coverArt ?? route.coverArt}
        icon="playlist"
        tracks={query.data?.tracks ?? []}
        loading={query.loading}
        error={query.error}
        retry={query.reload}
        sort={nav.playlistSort}
        onSortChange={nav.setPlaylistSort}
        filterable
        menu={{ playlistId: route.id }}
        onRemoveTrack={handleRemoveTrack}
        extraHeaderControls={
          <View style={styles.playlistTools}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Renomear playlist"
              onPress={openRename}
              style={({ pressed }) => [styles.toolBtn, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 }]}
            >
              <Icon name="edit" size={15} color={theme.ink} />
              <Text style={{ color: theme.ink, fontSize: 13, fontWeight: '700' }}>Renomear</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Excluir playlist"
              onPress={confirmDelete}
              style={({ pressed }) => [styles.toolBtn, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 }]}
            >
              <Icon name="trash" size={15} color={theme.danger} />
              <Text style={{ color: theme.danger, fontSize: 13, fontWeight: '700' }}>Excluir</Text>
            </Pressable>
          </View>
        }
      />

      {renaming ? (
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={() => setRenaming(false)} />
          <View style={styles.modalCenter} pointerEvents="box-none">
            <SafeAreaView style={{ width: '100%', maxWidth: 440, paddingHorizontal: 16 }}>
              <Panel>
                <View style={styles.modalHeader}>
                  <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flex: 1 }]}>Editar playlist</Text>
                  <IconButton name="close" label="Fechar" onPress={() => setRenaming(false)} />
                </View>
                <TextInput
                  autoFocus
                  value={nameDraft}
                  onChangeText={setNameDraft}
                  placeholder="Nome da playlist"
                  placeholderTextColor={theme.muted}
                  accessibilityLabel="Nome da playlist"
                  style={[styles.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.ink }]}
                />
                <TextInput
                  value={commentDraft}
                  onChangeText={setCommentDraft}
                  placeholder="Descrição (opcional)"
                  placeholderTextColor={theme.muted}
                  accessibilityLabel="Descrição da playlist"
                  style={[styles.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.ink }]}
                />
                <Action
                  label={saving ? 'Salvando…' : 'Salvar alterações'}
                  icon="check"
                  disabled={saving || !nameDraft.trim()}
                  onPress={() => void handleRename()}
                />
              </Panel>
            </SafeAreaView>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { paddingHorizontal: pagePadding, paddingBottom: 12, gap: 14 },
  headCenter: { alignItems: 'center', gap: 16 },
  headWide: { flexDirection: 'row', alignItems: 'flex-end', gap: 20 },
  headText: { alignItems: 'center', gap: 4, alignSelf: 'stretch' },
  subtitleLink: { minHeight: minTarget, justifyContent: 'center' },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  playButton: { flex: 1, minHeight: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  disc: { paddingHorizontal: pagePadding, paddingTop: 14, paddingBottom: 4, fontSize: 13, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' },
  trackWithRemove: { flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  playlistTools: { flexDirection: 'row', gap: 8 },
  toolBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modalCenter: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
});

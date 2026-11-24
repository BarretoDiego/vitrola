import { useCallback } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useArtists, usePlaylists, useRadios, useSongPages } from '../../data/catalog';
import { useDiscoteca } from '../../data';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type LibrarySection } from '../../nav';
import { useActions } from '../actions';
import { collectionDownloadSize } from '../download-size';
import { ArtistRow, Chip, Cover, ErrorMessage, Header, Message, RowSkeletons, TrackRow, pagePadding, rowHeight } from '../components';
import { Action, Icon, IconButton, usePalette } from '../primitives';
import { AlbumGrid } from './albums';
import { PodcastsSection } from './podcasts';

const sections: { id: LibrarySection; title: string }[] = [
  { id: 'artists', title: 'Artistas' },
  { id: 'albums', title: 'Álbuns' },
  { id: 'songs', title: 'Músicas' },
  { id: 'playlists', title: 'Playlists' },
  { id: 'podcasts', title: 'Podcasts' },
  { id: 'radios', title: 'Rádios' },
  { id: 'downloads', title: 'Downloads' },
];

export function LibraryScreen() {
  const nav = useNav();
  const { profile } = useDiscoteca();
  const section = nav.section;
  const needsServer = section !== 'downloads';
  return (
    <View style={styles.fill}>
      <Header large title="Biblioteca" right={<IconButton name="settings" label="Ajustes" onPress={() => nav.push({ name: 'settings' })} />} />
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist"
          contentContainerStyle={styles.chips}>
          {sections.map(({ id, title }) => <Chip key={id} label={title} active={section === id} onPress={() => nav.setSection(id)} />)}
        </ScrollView>
      </View>
      <View style={styles.fill}>
        {needsServer && !profile ? (
          <Message icon="cloud" title="Conecte sua biblioteca" detail="Use o pareamento ou o endereço do seu servidor de música. Faixas baixadas ficam em Downloads."
            action={<Action label="Abrir ajustes" onPress={() => nav.push({ name: 'settings' })} />} />
        ) : section === 'artists' ? <ArtistsSection />
          : section === 'albums' ? <AlbumsSection />
          : section === 'songs' ? <SongsSection />
          : section === 'playlists' ? <PlaylistsSection />
          : section === 'podcasts' ? <PodcastsSection />
          : section === 'radios' ? <RadiosSection />
          : <DownloadsSection />}
      </View>
    </View>
  );
}

const sorts = [
  { type: 'alphabeticalByName', label: 'A–Z' },
  { type: 'alphabeticalByArtist', label: 'Artista' },
  { type: 'newest', label: 'Recentes' },
] as const;

function AlbumsSection() {
  const theme = usePalette();
  const nav = useNav();
  const [sort, setSort] = [nav.albumSort, nav.setAlbumSort];
  return (
    <AlbumGrid key={sort} type={sort} header={
      <View accessibilityRole="radiogroup" accessibilityLabel="Ordenar álbuns" style={styles.sorts}>
        {sorts.map(option => (
          <Pressable key={option.type} accessibilityRole="radio" accessibilityState={{ checked: sort === option.type }}
            onPress={() => setSort(option.type)} style={styles.sort}>
            <Text style={{ color: sort === option.type ? theme.accent : theme.muted, fontWeight: sort === option.type ? '800' : '600', fontSize: 14 }}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    } />
  );
}

function ArtistsSection() {
  const theme = usePalette();
  const nav = useNav();
  const query = useArtists();
  const open = useCallback((artist: { id: string; name: string; coverArt?: string }) =>
    nav.push({ name: 'artist', id: artist.id, title: artist.name, coverArt: artist.coverArt }), [nav.push]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <FlatList data={query.data} keyExtractor={artist => artist.id} renderItem={({ item }) => <ArtistRow artist={item} onPress={open} />}
      getItemLayout={(_, index) => ({ length: 64, offset: 64 * index, index })} initialNumToRender={14} windowSize={9} removeClippedSubviews
      refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      ListEmptyComponent={query.loading ? <RowSkeletons count={9} round /> : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
        : <Message icon="artist" title="Nenhum artista" detail="Os artistas aparecem aqui depois que o servidor indexar a biblioteca." />} />
  );
}

function SongsSection() {
  const theme = usePalette();
  const actions = useActions();
  const pages = useSongPages();
  const { downloads, track: now, play } = useMediaLibrary();
  const items = pages.items;
  const playTrack = useCallback((track: MediaTrack) => void play(track, items), [items, play]);
  return (
    <FlatList data={items} keyExtractor={track => track.id} extraData={downloads}
      renderItem={({ item }) => <TrackRow track={item} current={now?.id === item.id} download={downloads[item.id]} onPress={playTrack} onMore={actions.track} />}
      getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
      onEndReached={pages.loadMore} onEndReachedThreshold={1.5} initialNumToRender={16} maxToRenderPerBatch={16} windowSize={9} removeClippedSubviews
      refreshControl={<RefreshControl refreshing={false} onRefresh={pages.reload} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      ListFooterComponent={pages.loading && items.length ? <ActivityIndicator style={{ padding: 16 }} color={theme.accent} /> : undefined}
      ListEmptyComponent={pages.loading ? <RowSkeletons count={9} /> : pages.error ? <ErrorMessage error={pages.error} retry={pages.reload} />
        : <Message icon="music" title="Nenhuma música" detail="As músicas aparecem aqui depois que o servidor indexar a biblioteca." />} />
  );
}

function PlaylistsSection() {
  const theme = usePalette();
  const nav = useNav();
  const query = usePlaylists();
  return (
    <FlatList data={query.data} keyExtractor={playlist => playlist.id}
      refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={`Playlist ${item.name}${item.songCount ? `, ${item.songCount} faixas` : ''}`}
          onPress={() => nav.push({ name: 'playlist', id: item.id, title: item.name, coverArt: item.coverArt })}
          style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.65 : 1 }]}>
          <Cover id={item.coverArt} size={56} seed={item.name} icon="playlist" />
          <View style={styles.grow}>
            <Text numberOfLines={1} style={{ color: theme.ink, fontWeight: '700', fontSize: 16 }}>{item.name}</Text>
            <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>
              {item.songCount ? `${item.songCount} ${item.songCount === 1 ? 'faixa' : 'faixas'}` : 'Playlist'}
            </Text>
          </View>
          <Icon name="more" size={14} color={theme.muted} />
        </Pressable>
      )}
      ListEmptyComponent={query.loading ? <RowSkeletons count={6} /> : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
        : <Message icon="playlist" title="Nenhuma playlist" detail="As playlists do servidor aparecem aqui." />} />
  );
}

function RadiosSection() {
  const actions = useActions();
  const query = useRadios();
  const { track: now, play } = useMediaLibrary();
  const playRadio = useCallback((track: MediaTrack) => void play(track, [track]), [play]);
  return (
    <FlatList data={query.data} keyExtractor={radio => radio.id} contentContainerStyle={{ paddingBottom: 24 }}
      renderItem={({ item }) => <TrackRow track={item} subtitle="Ao vivo" current={now?.id === item.id} disabled={!item.source} onPress={playRadio} onMore={actions.info} />}
      ListEmptyComponent={query.loading ? <RowSkeletons count={5} /> : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
        : <Message icon="radio" title="Nenhuma rádio" detail="Cadastre rádios no servidor para ouvi-las aqui." />} />
  );
}

function DownloadsSection() {
  const theme = usePalette();
  const actions = useActions();
  const { downloads, offlineTracks, pendingTracks, downloadsLoaded, downloadsError, track: now, play } = useMediaLibrary();
  const playTrack = useCallback((track: MediaTrack) => void play(track, offlineTracks), [offlineTracks, play]);
  const items = [...pendingTracks, ...offlineTracks];
  const summary = offlineTracks.length
    ? [`${offlineTracks.length} ${offlineTracks.length === 1 ? 'arquivo' : 'arquivos'} offline`, collectionDownloadSize(offlineTracks)].filter(Boolean).join(' · ')
    : undefined;
  return (
    <FlatList data={items} keyExtractor={track => track.id} extraData={downloads} contentContainerStyle={{ paddingBottom: 24 }}
      ListHeaderComponent={summary || downloadsError ? (
        <View style={{ paddingHorizontal: pagePadding, paddingBottom: 6, gap: 4 }}>
          {summary ? <Text style={{ color: theme.muted, fontSize: 14 }}>{summary}</Text> : null}
          {downloadsError ? <Text selectable style={{ color: theme.danger, fontSize: 14 }}>{downloadsError}</Text> : null}
        </View>
      ) : undefined}
      renderItem={({ item }) => {
        const state = downloads[item.id];
        const ready = state?.status === 'ready';
        const subtitle = state?.status === 'error' ? state.error ?? 'Falha no download'
          : state?.status === 'queued' ? 'Aguardando download'
          : state?.status === 'downloading' ? (state.progress == null ? 'Baixando…' : `Baixando · ${Math.round(state.progress * 100)}%`) : undefined;
        return <TrackRow track={item} subtitle={subtitle} current={now?.id === item.id} download={state} disabled={!ready && !!subtitle && state?.status !== 'error'}
          onPress={ready ? playTrack : actions.track} onMore={actions.track} />;
      }}
      ListEmptyComponent={downloadsLoaded
        ? <Message icon="download" title="Nenhum download" detail="Segure uma faixa ou álbum e escolha Baixar para ouvir sem internet." />
        : <RowSkeletons count={4} />} />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  chips: { paddingHorizontal: pagePadding, gap: 8, paddingBottom: 10 },
  sorts: { flexDirection: 'row', gap: 4, paddingHorizontal: pagePadding - 8, paddingBottom: 8 },
  sort: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, justifyContent: 'center' },
  listRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: pagePadding },
});

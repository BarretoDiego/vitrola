import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Album, Artist } from '../../../opensubsonic';
import { useSearch } from '../../data/catalog';
import { useDiscoteca } from '../../data';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type LibrarySection } from '../../nav';
import { useActions } from '../actions';
import { AlbumCard, Cover, ErrorMessage, Header, Message, RowSkeletons, SearchField, SectionTitle, TrackRow, minTarget, pagePadding } from '../components';
import { Icon, usePalette, type IconName } from '../primitives';
import { useAlbumHandlers, useDebounced } from './shared';

type Row =
  | { type: 'title'; id: string; title: string }
  | { type: 'artists'; id: string; artists: Artist[] }
  | { type: 'albums'; id: string; albums: Album[] }
  | { type: 'track'; id: string; track: MediaTrack };

const browse: { id: LibrarySection; title: string; icon: IconName }[] = [
  { id: 'artists', title: 'Artistas', icon: 'artist' },
  { id: 'albums', title: 'Álbuns', icon: 'album' },
  { id: 'songs', title: 'Músicas', icon: 'music' },
  { id: 'playlists', title: 'Playlists', icon: 'playlist' },
  { id: 'podcasts', title: 'Podcasts', icon: 'podcast' },
  { id: 'downloads', title: 'Downloads', icon: 'download' },
];

export function SearchScreen() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { profile } = useDiscoteca();
  const { downloads, track: now, play } = useMediaLibrary();
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (nav.pendingSearchQuery) {
      setQuery(nav.pendingSearchQuery);
      nav.consumePendingSearchQuery();
    }
  }, [nav]);
  const text = useDebounced(query, 280);
  const results = useSearch(text);
  const { open, more } = useAlbumHandlers();
  const waiting = query.trim() !== text.trim() || results.loading;

  const rows = useMemo<Row[]>(() => {
    const data = results.data;
    if (!data) return [];
    const list: Row[] = [];
    if (data.artists.length) list.push({ type: 'title', id: 't-artists', title: 'Artistas' }, { type: 'artists', id: 'artists', artists: data.artists });
    if (data.albums.length) list.push({ type: 'title', id: 't-albums', title: 'Álbuns' }, { type: 'albums', id: 'albums', albums: data.albums });
    if (data.songs.length) {
      list.push({ type: 'title', id: 't-songs', title: 'Músicas' });
      data.songs.forEach((track, index) => list.push({ type: 'track', id: `s-${index}-${track.id}`, track }));
    }
    return list;
  }, [results.data]);

  const songs = results.data?.songs;
  const playTrack = useCallback((track: MediaTrack) => void play(track, songs ?? [track]), [play, songs]);
  const renderItem = useCallback(({ item }: { item: Row }) => {
    switch (item.type) {
      case 'title': return <SectionTitle title={item.title} />;
      case 'artists': return (
        <FlatList horizontal data={item.artists} keyExtractor={artist => artist.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: pagePadding, gap: 14 }}
          renderItem={({ item: artist }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={`Artista ${artist.name}`}
              onPress={() => nav.push({ name: 'artist', id: artist.id, title: artist.name, coverArt: artist.coverArt })}
              style={({ pressed }) => [{ width: 96, alignItems: 'center', gap: 6, opacity: pressed ? 0.65 : 1 }]}>
              <Cover id={artist.coverArt} size={88} seed={artist.name} icon="artist" round />
              <Text numberOfLines={2} style={{ color: theme.ink, fontSize: 13, fontWeight: '600', textAlign: 'center' }}>{artist.name}</Text>
            </Pressable>
          )} />
      );
      case 'albums': return (
        <FlatList horizontal data={item.albums} keyExtractor={album => album.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: pagePadding, gap: 12 }}
          renderItem={({ item: album }) => <AlbumCard album={album} width={132} onPress={open} onLongPress={more} />} />
      );
      case 'track': return (
        <TrackRow track={item.track} current={now?.id === item.track.id} download={downloads[item.track.id]}
          onPress={playTrack} onMore={actions.track} />
      );
    }
  }, [actions.track, downloads, more, nav, now?.id, open, playTrack, theme.ink]);

  return (
    <View style={styles.fill}>
      <Header large title="Buscar" />
      <View style={styles.field}><SearchField query={query} setQuery={setQuery} /></View>
      {!profile ? (
        <Message icon="cloud" title="Conecte sua biblioteca" detail="A busca usa o servidor de música."
          action={<Pressable accessibilityRole="button" onPress={() => nav.push({ name: 'settings' })} style={styles.link}>
            <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 16 }}>Abrir ajustes</Text></Pressable>} />
      ) : !query.trim() ? (
        <View style={styles.browse}>
          <SectionTitle title="Navegar" />
          <View style={styles.tiles}>
            {browse.map(({ id, title, icon }, index) => (
              <Pressable key={id} accessibilityRole="button" accessibilityLabel={title} onPress={() => nav.openLibrary(id)}
                style={({ pressed }) => [styles.tile, { backgroundColor: theme.tones[index % 3][0], opacity: pressed ? 0.75 : 1 }]}>
                <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{title}</Text>
                <Icon name={icon} size={26} color={theme.tones[index % 3][1]} />
              </Pressable>
            ))}
          </View>
        </View>
      ) : results.error && !results.data ? (
        <ErrorMessage error={results.error} retry={results.reload} />
      ) : waiting && !rows.length ? (
        <View style={{ paddingTop: 12 }}><RowSkeletons count={7} /></View>
      ) : (
        <FlatList data={rows} keyExtractor={row => row.id} renderItem={renderItem} keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 24 }} initialNumToRender={10} windowSize={7}
          ListEmptyComponent={<Message icon="search" title="Nenhum resultado" detail="Tente outro título, álbum ou artista." />} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  field: { paddingHorizontal: pagePadding, paddingBottom: 8 },
  browse: { paddingTop: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: pagePadding },
  tile: { flexGrow: 1, flexBasis: '44%', minHeight: 84, borderRadius: 16, borderCurve: 'continuous', padding: 14, justifyContent: 'space-between' },
  link: { minHeight: minTarget, justifyContent: 'center', paddingHorizontal: 12 },
});

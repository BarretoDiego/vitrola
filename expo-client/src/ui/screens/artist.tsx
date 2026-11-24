import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { loadArtistTracks, useArtist } from '../../data/catalog';
import { useDiscoteca } from '../../data';
import { useMediaLibrary } from '../../media';
import { useNav, type Route } from '../../nav';
import { useActions } from '../actions';
import { AlbumCard, AlbumSkeletons, Cover, ErrorMessage, Header, Message, SectionTitle, pagePadding, useGrid } from '../components';
import { Icon, common, usePalette } from '../primitives';
import { useAlbumHandlers } from './shared';

export function ArtistScreen({ route }: { route: Extract<Route, { name: 'artist' }> }) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { client, profile } = useDiscoteca();
  const { play } = useMediaLibrary();
  const query = useArtist(route.id);
  const grid = useGrid();
  const { open, more } = useAlbumHandlers();
  const [working, setWorking] = useState<'play' | 'shuffle' | null>(null);
  const artist = query.data?.artist;
  const albums = query.data?.albums ?? [];

  const start = useCallback(async (shuffle: boolean) => {
    if (!client || !profile || working || !albums.length) return;
    setWorking(shuffle ? 'shuffle' : 'play');
    try {
      const tracks = await loadArtistTracks(client, profile, albums);
      if (!tracks.length) { actions.notify('Nenhuma faixa para reproduzir'); return; }
      await play(shuffle ? tracks[Math.floor(Math.random() * tracks.length)] : tracks[0], tracks, { shuffle });
    } catch {
      actions.notify('Não foi possível carregar as faixas');
    } finally {
      setWorking(null);
    }
  }, [actions, albums, client, play, profile, working]);

  const name = artist?.name ?? route.title;
  const header = (
    <View style={styles.head}>
      <Cover id={artist?.coverArt ?? route.coverArt} size={160} seed={name ?? ''} icon="artist" round />
      <Text accessibilityRole="header" style={[common.title, { color: theme.ink, textAlign: 'center', fontSize: 28 }]}>{name}</Text>
      {albums.length ? <Text style={{ color: theme.muted, fontSize: 14 }}>{albums.length} {albums.length === 1 ? 'álbum' : 'álbuns'}</Text> : null}
      <View style={styles.buttons}>
        <ArtistPlay label="Tocar" icon="play" busy={working === 'play'} disabled={!albums.length || !!working} onPress={() => void start(false)} />
        <ArtistPlay label="Aleatório" icon="shuffle" secondary busy={working === 'shuffle'} disabled={!albums.length || !!working} onPress={() => void start(true)} />
      </View>
      {albums.length ? <View style={{ alignSelf: 'stretch' }}><SectionTitle title="Álbuns" /></View> : null}
    </View>
  );
  return (
    <View style={styles.fill}>
      <Header onBack={nav.pop} />
      <FlatList key={grid.columns} data={albums} numColumns={grid.columns} keyExtractor={album => album.id}
        renderItem={({ item }) => <AlbumCard album={{ ...item, artist: undefined }} width={grid.width} onPress={open} onLongPress={more} />}
        ListHeaderComponent={header} columnWrapperStyle={{ gap: grid.gap, paddingHorizontal: pagePadding }}
        ItemSeparatorComponent={Gap} contentContainerStyle={{ paddingBottom: 24 }}
        ListEmptyComponent={query.loading ? <View style={{ paddingHorizontal: pagePadding }}><AlbumSkeletons width={grid.width} count={grid.columns} /></View>
          : query.error ? <ErrorMessage error={query.error} retry={query.reload}/>
          : <Message icon="album" title="Nenhum álbum" detail="Este artista não tem álbuns na biblioteca." />} />
    </View>
  );
}

function ArtistPlay({ label, icon, secondary, busy, disabled, onPress }: {
  label: string; icon: 'play' | 'shuffle'; secondary?: boolean; busy: boolean; disabled: boolean; onPress: () => void;
}) {
  const theme = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.playButton, { backgroundColor: secondary ? theme.elevated : theme.accent, opacity: disabled && !busy ? 0.45 : pressed ? 0.8 : 1 }]}>
      <Icon name={icon} size={18} color={secondary ? theme.ink : theme.accentInk} />
      <Text style={{ color: secondary ? theme.ink : theme.accentInk, fontWeight: '800', fontSize: 16 }}>{busy ? 'Carregando…' : label}</Text>
    </Pressable>
  );
}

function Gap() {
  return <View style={{ height: 16 }} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { alignItems: 'center', gap: 8, paddingBottom: 8, paddingHorizontal: 0 },
  buttons: { flexDirection: 'row', gap: 10, paddingHorizontal: pagePadding, alignSelf: 'stretch', paddingTop: 8 },
  playButton: { flex: 1, minHeight: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});

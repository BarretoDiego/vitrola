import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { loadArtistTracks, useArtist } from '../../data/catalog';
import { useDiscoteca } from '../../data';
import { useMediaLibrary } from '../../media';
import { useNav, type Route } from '../../nav';
import { useActions } from '../actions';
import { AlbumCard, AlbumSkeletons, Cover, ErrorMessage, Header, Message, SectionTitle, pagePadding, useGrid } from '../components';
import { CoverFlow, CoverFlowButton, CoverFlowEmpty, CoverFlowWorkspace, useCoverFlowMode } from '../cover-flow';
import { Icon, IconButton, common, usePalette } from '../primitives';
import { useAlbumHandlers } from './shared';

export function ArtistScreen({ route }: { route: Extract<Route, { name: 'artist' }> }) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { client, profile } = useDiscoteca();
  const { play, startRadio } = useMediaLibrary();
  const query = useArtist(route.id);
  const grid = useGrid();
  const flow = useCoverFlowMode();
  const { open, more } = useAlbumHandlers();
  const [working, setWorking] = useState<'play' | 'shuffle' | 'radio' | null>(null);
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

  const launchRadio = useCallback(async () => {
    if (!client || working) return;
    setWorking('radio');
    try {
      const ok = await startRadio({ kind: 'artist', artistId: route.id, artistName: name ?? 'Artista' });
      if (!ok) actions.notify('Não foi possível montar rádio para este artista');
    } finally {
      setWorking(null);
    }
  }, [actions, client, name, route.id, startRadio, working]);

  const showArtistOptions = () => actions.artist(
    artist ?? { id: route.id, name: name ?? 'Artista', coverArt: route.coverArt, albumCount: albums.length },
    albums,
  );
  if (flow.enabled) return (
    <CoverFlowWorkspace title={name} onBack={nav.pop} actions={albums.length ? (
      <>
        <IconButton name="play" label={working === 'play' ? 'Carregando faixas' : 'Tocar artista'} color="#fff4fa"
          disabled={!!working} onPress={() => void start(false)} />
        <IconButton name="shuffle" label="Tocar artista no aleatório" color="#fff4fa"
          disabled={!!working} onPress={() => void start(true)} />
        <IconButton name="radio" label="Iniciar rádio do artista" color="#fff4fa"
          disabled={!client || !!working} onPress={() => void launchRadio()} />
        <IconButton name="dots" label="Mais opções do artista" color="#fff4fa" onPress={showArtistOptions} />
      </>
    ) : undefined}>
      {albums.length ? (
        <CoverFlow items={albums.map(album => ({
          id: album.id,
          title: album.name,
          subtitle: album.year?.toString(),
          coverArt: album.coverArt,
          icon: 'album',
          album: true,
          open: () => open(album),
          more: () => more(album),
        }))} />
      ) : <CoverFlowEmpty title="Nenhum álbum" error={query.error} loading={query.loading} retry={query.reload} />}
    </CoverFlowWorkspace>
  );

  const header = (
    <View style={styles.head}>
      <Cover id={artist?.coverArt ?? route.coverArt} size={160} seed={name ?? ''} icon="artist" round />
      <Text accessibilityRole="header" style={[common.title, { color: theme.ink, textAlign: 'center', fontSize: 28 }]}>{name}</Text>
      {albums.length ? <Text style={{ color: theme.muted, fontSize: 14 }}>{albums.length} {albums.length === 1 ? 'álbum' : 'álbuns'}</Text> : null}
      <View style={styles.buttons}>
        <ArtistPlay label="Tocar" icon="play" busy={working === 'play'} disabled={!albums.length || !!working} onPress={() => void start(false)} />
        <ArtistPlay label="Aleatório" icon="shuffle" secondary busy={working === 'shuffle'} disabled={!albums.length || !!working} onPress={() => void start(true)} />
        <ArtistPlay label="Rádio" icon="radio" secondary busy={working === 'radio'} disabled={!client || !!working} onPress={() => void launchRadio()} />
      </View>
      {albums.length ? <View style={{ alignSelf: 'stretch' }}><SectionTitle title="Álbuns" /></View> : null}
    </View>
  );
  return (
    <View style={styles.fill}>
      <Header
        onBack={nav.pop}
        right={albums.length ? (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <CoverFlowButton />
            <IconButton name="dots" label={`Mais opções para ${name ?? 'artista'}`} onPress={showArtistOptions} />
          </View>
        ) : undefined}
      />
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
  label: string; icon: 'play' | 'shuffle' | 'radio'; secondary?: boolean; busy: boolean; disabled: boolean; onPress: () => void;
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

import { memo, useCallback } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Album, AlbumListType } from '../../../opensubsonic';
import { invalidateCatalog, shelfTitles, useAlbumShelf, usePlaylists } from '../../data/catalog';
import { useDiscoteca, type PinnedItem } from '../../data';
import { useNav } from '../../nav';
import { useActions } from '../actions';
import { AlbumCard, AlbumSkeletons, Cover, Header, Message, SectionTitle, pagePadding } from '../components';
import { hapticSelection } from '../haptics';
import { Action, Icon, IconButton, Panel, common, usePalette } from '../primitives';
import { Horizon } from '../primitives';
import { useAlbumHandlers } from './shared';

const shelfWidth = 144;

function greeting() {
  const hour = new Date().getHours();
  return hour < 5 ? 'Boa madrugada' : hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
}

const Shelf = memo(function Shelf({ type }: { type: Exclude<AlbumListType, 'starred' | 'alphabeticalByName' | 'alphabeticalByArtist'> }) {
  const query = useAlbumShelf(type);
  const nav = useNav();
  const { open, more } = useAlbumHandlers();
  const render = useCallback(({ item }: { item: Album }) => (
    <AlbumCard album={item} width={shelfWidth} onPress={open} onLongPress={more} />
  ), [more, open]);
  if (!query.loading && !query.data?.length) return null;
  return (
    <View>
      <SectionTitle title={shelfTitles[type]} hint="Mostra todos os álbuns desta lista"
        onPress={type === 'random' ? undefined : () => nav.push({ name: 'albums', type, title: shelfTitles[type] })} />
      {query.data?.length ? (
        <FlatList horizontal data={query.data} keyExtractor={album => album.id} renderItem={render}
          showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf} ItemSeparatorComponent={HGap}
          initialNumToRender={4} windowSize={5} />
      ) : <View style={{ paddingHorizontal: pagePadding }}><AlbumSkeletons width={shelfWidth} count={3} /></View>}
    </View>
  );
});

function HGap() {
  return <View style={{ width: 12 }} />;
}

function Playlists() {
  const theme = usePalette();
  const nav = useNav();
  const query = usePlaylists();
  if (!query.data?.length) return null;
  return (
    <View>
      <SectionTitle title="Playlists" onPress={() => nav.openLibrary('playlists')} hint="Abre suas playlists na biblioteca" />
      <FlatList horizontal data={query.data.slice(0, 12)} keyExtractor={item => item.id} showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.shelf} ItemSeparatorComponent={HGap}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={`Playlist ${item.name}`}
            onPress={() => nav.push({ name: 'playlist', id: item.id, title: item.name, coverArt: item.coverArt })}
            style={({ pressed }) => [{ width: shelfWidth, gap: 6, opacity: pressed ? 0.7 : 1 }]}>
            <Cover id={item.coverArt} size={shelfWidth} seed={item.name} icon="playlist" />
            <Text numberOfLines={2} style={{ color: theme.ink, fontWeight: '700', fontSize: 14, lineHeight: 18 }}>{item.name}</Text>
            {item.songCount ? <Text style={{ color: theme.muted, fontSize: 12 }}>{item.songCount} {item.songCount === 1 ? 'faixa' : 'faixas'}</Text> : null}
          </Pressable>
        )} />
    </View>
  );
}

function PinnedShelf() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { pins, togglePin } = useDiscoteca();
  if (!pins.length) return null;

  const openPin = (pin: PinnedItem) => {
    if (pin.kind === 'album') nav.push({ name: 'album', id: pin.id, title: pin.title, coverArt: pin.coverArt, subtitle: pin.subtitle });
    else if (pin.kind === 'artist') nav.push({ name: 'artist', id: pin.id, title: pin.title, coverArt: pin.coverArt });
    else nav.push({ name: 'playlist', id: pin.id, title: pin.title, coverArt: pin.coverArt });
  };

  return (
    <View>
      <SectionTitle title="Fixados" />
      <FlatList
        horizontal
        data={pins}
        keyExtractor={(pin) => `${pin.kind}:${pin.id}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.shelf}
        ItemSeparatorComponent={HGap}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Fixado: ${item.title}`}
            accessibilityHint="Abre o item fixado. Toque longo para desafixar"
            onPress={() => openPin(item)}
            onLongPress={() => {
              hapticSelection();
              togglePin({ kind: item.kind, id: item.id, title: item.title, subtitle: item.subtitle, coverArt: item.coverArt });
              actions.notify('Removido dos fixados');
            }}
            delayLongPress={320}
            style={({ pressed }) => [{ width: 124, gap: 6, opacity: pressed ? 0.7 : 1 }]}
          >
            <Cover
              id={item.coverArt}
              size={124}
              seed={item.title}
              icon={item.kind === 'artist' ? 'artist' : item.kind === 'playlist' ? 'playlist' : 'album'}
              round={item.kind === 'artist'}
            />
            <Text numberOfLines={2} style={{ color: theme.ink, fontWeight: '700', fontSize: 13, lineHeight: 17, textAlign: item.kind === 'artist' ? 'center' : 'left' }}>
              {item.title}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

export function HomeScreen() {
  const theme = usePalette();
  const nav = useNav();
  const { profile, status, error, refresh, loading } = useDiscoteca();
  const settings = (
    <IconButton name="settings" label="Ajustes" onPress={() => nav.push({ name: 'settings' })} />
  );
  const reload = useCallback(() => {
    invalidateCatalog();
    void refresh();
  }, [refresh]);

  return (
    <View style={styles.fill}>
      <Header large title={greeting()} right={settings} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading && !!profile} onRefresh={reload} tintColor={theme.accent} />}>
        {!profile ? (
          status === 'loading' ? <HomeSkeleton /> : (
            <View style={[styles.hero, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Horizon />
              <View style={{ padding: 20, gap: 10 }}>
                <Text accessibilityRole="header" style={[common.title, { color: theme.ink, fontSize: 28 }]}>Sua música, no bolso</Text>
                <Text style={[common.body, { color: theme.muted, maxWidth: 220 }]}>Conecte o servidor para ouvir sua biblioteca.</Text>
                <View style={{ flexDirection: 'row' }}>
                  <Action label="Conectar ao servidor" icon="cloud" onPress={() => nav.push({ name: 'settings' })} />
                </View>
              </View>
            </View>
          )
        ) : (
          <>
            {status === 'offline' || status === 'error' ? (
              <View style={{ paddingHorizontal: pagePadding }}>
                <Panel>
                  <View style={common.row}>
                    <Icon name="offline" color={theme.danger} />
                    <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flexShrink: 1 }]}>Servidor indisponível</Text>
                  </View>
                  <Text selectable style={[common.body, { color: theme.muted }]}>{error ?? 'Confira a conexão. Suas faixas baixadas continuam disponíveis.'}</Text>
                  <View style={styles.actions}>
                    <Action label="Tentar novamente" icon="refresh" onPress={reload} />
                    <Action label="Ver downloads" icon="download" secondary onPress={() => nav.openLibrary('downloads')} />
                  </View>
                </Panel>
              </View>
            ) : null}
            <PinnedShelf />
            <Shelf type="recent" />
            <Shelf type="newest" />
            <Shelf type="frequent" />
            <Playlists />
            <Shelf type="random" />
          </>
        )}
        {profile && status === 'online' ? <EmptyHint /> : null}
      </ScrollView>
    </View>
  );
}

/** Shown only when a connected server has no albums at all. */
function EmptyHint() {
  const query = useAlbumShelf('newest');
  if (query.loading || query.error || query.data?.length) return null;
  return <Message icon="album" title="Biblioteca vazia" detail="Quando o servidor indexar sua música, os álbuns aparecem aqui." />;
}

function HomeSkeleton() {
  return (
    <View style={{ paddingHorizontal: pagePadding, gap: 24 }}>
      <AlbumSkeletons width={shelfWidth} count={3} />
      <AlbumSkeletons width={shelfWidth} count={3} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingBottom: 28, gap: 8 },
  shelf: { paddingHorizontal: pagePadding },
  hero: { marginHorizontal: pagePadding, borderRadius: 24, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});

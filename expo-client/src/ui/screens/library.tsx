import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, BackHandler, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAlbumShelf, useArtists, useGenres, usePlaylists, useRadios, useSongPages, useStarred } from '../../data/catalog';
import { useDiscoteca, type PinnedItem } from '../../data';
import { sortTracks } from '../../data/track-sorting';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type LibrarySection } from '../../nav';
import { useActions } from '../actions';
import { collectionDownloadSize } from '../download-size';
import { CoverFlow, CoverFlowButton, CoverFlowEmpty, CoverFlowWorkspace, isCoverFlowSection, useCoverFlowMode } from '../cover-flow';
import {
  AlbumCard, ArtistRow, Chip, Cover, ErrorMessage, Header, Message, QuickFilterBar, RowSkeletons, SectionTitle,
  TrackRow, TrackSortBar, filterTracksLocally, pagePadding, rowHeight,
} from '../components';
import { hapticLight, hapticSelection, hapticSuccess, hapticWarning } from '../haptics';
import { Action, Icon, IconButton, Panel, common, usePalette } from '../primitives';
import { AlbumGrid } from './albums';
import { PodcastsSection } from './podcasts';
import { useAlbumHandlers } from './shared';

const sections: { id: LibrarySection; title: string }[] = [
  { id: 'favorites', title: 'Favoritas' },
  { id: 'artists', title: 'Artistas' },
  { id: 'albums', title: 'Álbuns' },
  { id: 'genres', title: 'Gêneros' },
  { id: 'songs', title: 'Músicas' },
  { id: 'playlists', title: 'Playlists' },
  { id: 'podcasts', title: 'Podcasts' },
  { id: 'radios', title: 'Rádios' },
  { id: 'downloads', title: 'Downloads' },
];

export function LibraryScreen() {
  const nav = useNav();
  const { profile, pins } = useDiscoteca();
  const section = nav.section;
  const needsServer = section !== 'downloads';
  const flow = useCoverFlowMode();
  const supportsFlow = isCoverFlowSection(section);
  const content = needsServer && !profile ? (
    <Message icon="cloud" title="Conecte sua biblioteca" detail="Use o pareamento ou o endereço do seu servidor de música. Faixas baixadas ficam em Downloads."
      action={<Action label="Abrir ajustes" onPress={() => nav.push({ name: 'settings' })} />} />
  ) : section === 'favorites' ? <FavoritesSection />
    : section === 'artists' ? <ArtistsSection />
    : section === 'albums' ? <AlbumsSection />
    : section === 'genres' ? <GenresSection />
    : section === 'songs' ? <SongsSection />
    : section === 'playlists' ? <PlaylistsSection />
    : section === 'podcasts' ? <PodcastsSection />
    : section === 'radios' ? <RadiosSection />
    : <DownloadsSection />;
  if (profile && supportsFlow && flow.enabled) {
    const title = sections.find(item => item.id === section)?.title;
    const sortIndex = sorts.findIndex(item => item.type === nav.albumSort);
    return (
      <CoverFlowWorkspace title={title} chooseSection={nav.setSection}
        actions={section === 'albums' ? (
          <IconButton name="sort" label={`Ordenação: ${sorts[sortIndex]?.label}. Alterar ordem`}
            color="#fff4fa" onPress={() => nav.setAlbumSort(sorts[(sortIndex + 1) % sorts.length].type)} />
        ) : undefined}>
        {content}
      </CoverFlowWorkspace>
    );
  }
  return (
    <View style={styles.fill}>
      <Header large={!flow.landscape} title="Biblioteca" right={(
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {profile && supportsFlow ? <CoverFlowButton /> : null}
          <IconButton name="settings" label="Ajustes" onPress={() => nav.push({ name: 'settings' })} />
        </View>
      )} />
      {pins.length > 0 && profile ? <LibraryPinsStrip /> : null}
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist"
          contentContainerStyle={styles.chips}>
          {sections.map(({ id, title }) => <Chip key={id} label={title} active={section === id} onPress={() => nav.setSection(id)} />)}
        </ScrollView>
      </View>
      <View style={styles.fill}>{content}</View>
    </View>
  );
}

function LibraryPinsStrip() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { pins, togglePin } = useDiscoteca();
  const openPin = (pin: PinnedItem) => {
    if (pin.kind === 'album') nav.push({ name: 'album', id: pin.id, title: pin.title, coverArt: pin.coverArt, subtitle: pin.subtitle });
    else if (pin.kind === 'artist') nav.push({ name: 'artist', id: pin.id, title: pin.title, coverArt: pin.coverArt });
    else nav.push({ name: 'playlist', id: pin.id, title: pin.title, coverArt: pin.coverArt });
  };
  return (
    <View style={{ paddingBottom: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pinsRow}>
        {pins.map((pin) => (
          <Pressable
            key={`${pin.kind}:${pin.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Fixado: ${pin.title}`}
            onPress={() => openPin(pin)}
            onLongPress={() => {
              hapticSelection();
              togglePin({ kind: pin.kind, id: pin.id, title: pin.title, subtitle: pin.subtitle, coverArt: pin.coverArt });
              actions.notify('Removido dos fixados');
            }}
            delayLongPress={320}
            style={({ pressed }) => [
              styles.pinPill,
              { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Cover
              id={pin.coverArt}
              size={28}
              seed={pin.title}
              icon={pin.kind === 'artist' ? 'artist' : pin.kind === 'playlist' ? 'playlist' : 'album'}
              round={pin.kind === 'artist'}
            />
            <Text numberOfLines={1} style={{ color: theme.ink, fontSize: 13, fontWeight: '700', maxWidth: 130 }}>{pin.title}</Text>
            <Icon name="pinFill" size={12} color={theme.accent} />
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function FavoritesSection() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { annotationVersion } = useDiscoteca();
  const { downloads, track: now, play } = useMediaLibrary();
  const query = useStarred();
  const { open: openAlbum, more: moreAlbum } = useAlbumHandlers();

  const songs = query.data?.songs ?? [];
  const albums = query.data?.albums ?? [];
  const artists = query.data?.artists ?? [];
  const playTrack = useCallback((track: MediaTrack) => void play(track, songs), [play, songs]);
  const extraData = useMemo(() => ({ downloads, annotationVersion }), [downloads, annotationVersion]);

  const hasAny = songs.length > 0 || albums.length > 0 || artists.length > 0;

  return (
    <FlatList
      data={songs}
      keyExtractor={(track) => track.id}
      extraData={extraData}
      refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      ListHeaderComponent={
        hasAny ? (
          <View style={{ gap: 8, paddingBottom: 6 }}>
            {songs.length > 0 ? (
              <View style={styles.favButtons}>
                <Action label="Tocar favoritas" icon="play" onPress={() => { hapticLight(); void play(songs[0], songs, { shuffle: false }); }} />
                <Action
                  label="Aleatório"
                  icon="shuffle"
                  secondary
                  onPress={() => { hapticLight(); void play(songs[Math.floor(Math.random() * songs.length)], songs, { shuffle: true }); }}
                />
              </View>
            ) : null}
            {albums.length > 0 ? (
              <View>
                <SectionTitle title="Álbuns favoritos" />
                <FlatList
                  horizontal
                  data={albums}
                  keyExtractor={(a) => a.id}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: pagePadding, gap: 12 }}
                  renderItem={({ item }) => <AlbumCard album={item} width={132} onPress={openAlbum} onLongPress={moreAlbum} />}
                />
              </View>
            ) : null}
            {artists.length > 0 ? (
              <View>
                <SectionTitle title="Artistas favoritos" />
                <FlatList
                  horizontal
                  data={artists}
                  keyExtractor={(a) => a.id}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: pagePadding, gap: 14 }}
                  renderItem={({ item }) => (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => nav.push({ name: 'artist', id: item.id, title: item.name, coverArt: item.coverArt })}
                      onLongPress={() => actions.artist(item)}
                      style={({ pressed }) => [{ width: 92, alignItems: 'center', gap: 6, opacity: pressed ? 0.65 : 1 }]}
                    >
                      <Cover id={item.coverArt} size={84} seed={item.name} icon="artist" round />
                      <Text numberOfLines={2} style={{ color: theme.ink, fontSize: 12, fontWeight: '700', textAlign: 'center' }}>{item.name}</Text>
                    </Pressable>
                  )}
                />
              </View>
            ) : null}
            {songs.length > 0 ? <SectionTitle title={`Músicas curtidas (${songs.length})`} /> : null}
          </View>
        ) : undefined
      }
      renderItem={({ item }) => (
        <TrackRow track={item} current={now?.id === item.id} download={downloads[item.id]} onPress={playTrack} onMore={actions.track} />
      )}
      ListEmptyComponent={
        query.loading ? <RowSkeletons count={8} />
          : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
          : !hasAny ? <Message icon="heart" title="Nenhuma favorita ainda" detail="Toque no coração no player ou no menu de uma faixa para salvar suas músicas favoritas." />
          : undefined
      }
    />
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
  const actions = useActions();
  const query = useArtists();
  const flow = useCoverFlowMode();
  const open = useCallback((artist: { id: string; name: string; coverArt?: string }) =>
    nav.push({ name: 'artist', id: artist.id, title: artist.name, coverArt: artist.coverArt }), [nav.push]); // eslint-disable-line react-hooks/exhaustive-deps
  if (flow.enabled) {
    if (!query.data?.length) return <CoverFlowEmpty title="Nenhum artista" loading={query.loading} error={query.error} retry={query.reload} />;
    return <CoverFlow items={query.data.map(artist => ({
      id: artist.id,
      title: artist.name,
      subtitle: artist.albumCount === undefined ? undefined : `${artist.albumCount} ${artist.albumCount === 1 ? 'álbum' : 'álbuns'}`,
      coverArt: artist.coverArt,
      icon: 'artist',
      open: () => open(artist),
      more: () => actions.artist(artist),
    }))} />;
  }
  return (
    <FlatList
      data={query.data}
      keyExtractor={artist => artist.id}
      renderItem={({ item }) => <ArtistRow artist={item} onPress={open} onLongPress={actions.artist} />}
      getItemLayout={(_, index) => ({ length: 64, offset: 64 * index, index })}
      initialNumToRender={14}
      windowSize={9}
      removeClippedSubviews
      refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      ListEmptyComponent={query.loading ? <RowSkeletons count={9} round /> : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
        : <Message icon="artist" title="Nenhum artista" detail="Os artistas aparecem aqui depois que o servidor indexar a biblioteca." />}
    />
  );
}

function GenresSection() {
  const theme = usePalette();
  const nav = useNav();
  const flow = useCoverFlowMode();
  const query = useGenres();
  const recent = useAlbumShelf('newest');
  const genreCovers = useMemo(() => {
    const covers = new Map<string, string>();
    for (const album of recent.data ?? []) {
      if (!album.genre || !album.coverArt) continue;
      const key = album.genre.trim().toLocaleLowerCase('pt-BR');
      if (!covers.has(key)) covers.set(key, album.coverArt);
    }
    return covers;
  }, [recent.data]);
  const items = (query.data ?? []).map(genre => ({
    id: genre.value,
    title: genre.value,
    subtitle: genre.albumCount === undefined ? undefined : `${genre.albumCount} ${genre.albumCount === 1 ? 'álbum' : 'álbuns'}`,
    coverArt: genreCovers.get(genre.value.trim().toLocaleLowerCase('pt-BR')),
    icon: 'music' as const,
    open: () => nav.push({ name: 'genre', id: genre.value, title: genre.value }),
  }));

  if (flow.enabled) return items.length ? <CoverFlow items={items} /> :
    <CoverFlowEmpty title="Nenhum gênero" loading={query.loading} error={query.error} retry={query.reload} />;
  return (
    <FlatList
      data={items}
      keyExtractor={item => item.id}
      contentContainerStyle={{ paddingHorizontal: pagePadding, paddingBottom: 24 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={item.title} onPress={item.open}
          style={({ pressed }) => [styles.genreRow, { opacity: pressed ? 0.7 : 1 }]}>
          <Cover id={item.coverArt} size={52} seed={item.title} icon="music" />
          <View style={styles.fill}>
            <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 16 }}>{item.title}</Text>
            {item.subtitle ? <Text style={{ color: theme.muted, fontSize: 13 }}>{item.subtitle}</Text> : null}
          </View>
          <Icon name="more" size={14} color={theme.muted} />
        </Pressable>
      )}
      ListEmptyComponent={query.loading ? <RowSkeletons count={6} /> : query.error ? <ErrorMessage error={query.error} retry={query.reload} />
        : <Message icon="music" title="Nenhum gênero" detail="Os gêneros vêm das tags da sua biblioteca." />}
    />
  );
}

function SongsSection() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { isStarred, annotationVersion } = useDiscoteca();
  const pages = useSongPages();
  const { downloads, track: now, play } = useMediaLibrary();
  const items = pages.items;
  const sort = nav.songsSort;
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  // When a non-default sort is selected, automatically page through remaining tracks in background for complete sorting.
  useEffect(() => {
    if (sort.field === 'default' || pages.done || pages.loading || pages.error || items.length === 0) return;
    const timer = setTimeout(() => pages.loadMore(), 80);
    return () => clearTimeout(timer);
  }, [items.length, pages, sort.field]);

  const sortedItems = useMemo(
    () => sortTracks(items, sort, { isStarred }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- annotationVersion invalidates live starred overlay
    [annotationVersion, isStarred, items, sort],
  );

  const visibleItems = useMemo(
    () => filterTracksLocally(sortedItems, filterQuery),
    [filterQuery, sortedItems],
  );

  const playTrack = useCallback((track: MediaTrack) => void play(track, visibleItems), [visibleItems, play]);
  const extraData = useMemo(() => ({ downloads, annotationVersion }), [downloads, annotationVersion]);
  const indexingNote = sort.field !== 'default' && !pages.done && items.length > 0
    ? `Indexando ${items.length} músicas para ordenação completa…`
    : undefined;

  return (
    <View style={styles.fill}>
      {items.length > 0 ? (
        <>
          <QuickFilterBar
            query={filterQuery}
            onChange={setFilterQuery}
            open={filterOpen}
            onToggle={() => setFilterOpen((v) => !v)}
            placeholder="Filtrar músicas carregadas…"
            count={visibleItems.length}
            total={sortedItems.length}
          />
          <TrackSortBar sort={sort} onChange={nav.setSongsSort} statusNote={indexingNote} />
        </>
      ) : null}
      <FlatList
        data={visibleItems}
        keyExtractor={track => track.id}
        extraData={extraData}
        renderItem={({ item }) => (
          <TrackRow track={item} current={now?.id === item.id} download={downloads[item.id]} onPress={playTrack} onMore={actions.track} />
        )}
        getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
        onEndReached={pages.loadMore}
        onEndReachedThreshold={1.5}
        initialNumToRender={16}
        maxToRenderPerBatch={16}
        windowSize={9}
        removeClippedSubviews
        refreshControl={<RefreshControl refreshing={false} onRefresh={pages.reload} tintColor={theme.accent} />}
        contentContainerStyle={{ paddingBottom: 24 }}
        ListFooterComponent={pages.loading && items.length ? <ActivityIndicator style={{ padding: 16 }} color={theme.accent} /> : undefined}
        ListEmptyComponent={pages.loading ? <RowSkeletons count={9} /> : pages.error ? <ErrorMessage error={pages.error} retry={pages.reload} />
          : filterQuery.trim()
            ? <Message icon="search" title="Sem resultados no filtro" detail="Tente outro termo ou limpe o filtro rápido." />
            : <Message icon="music" title="Nenhuma música" detail="As músicas aparecem aqui depois que o servidor indexar a biblioteca." />}
      />
    </View>
  );
}

function PlaylistsSection() {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const { client, profile, createPlaylist } = useDiscoteca();
  const query = usePlaylists();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!creating) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setCreating(false);
      return true;
    });
    return () => sub.remove();
  }, [creating]);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await createPlaylist(trimmed);
      hapticSuccess();
      setNewName('');
      setCreating(false);
      actions.notify(`Playlist "${trimmed}" criada`);
      query.reload();
    } catch (err) {
      hapticWarning();
      actions.notify(err instanceof Error ? err.message : 'Não foi possível criar a playlist');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.fill}>
      <FlatList
        data={query.data}
        keyExtractor={playlist => playlist.id}
        refreshControl={<RefreshControl refreshing={false} onRefresh={query.reload} tintColor={theme.accent} />}
        contentContainerStyle={{ paddingBottom: 24 }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: pagePadding, paddingBottom: 10 }}>
            <Action label="Nova playlist" icon="plus" secondary onPress={() => { hapticLight(); setCreating(true); }} />
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Playlist ${item.name}${item.songCount ? `, ${item.songCount} faixas` : ''}`}
            onPress={() => nav.push({ name: 'playlist', id: item.id, title: item.name, coverArt: item.coverArt })}
            onLongPress={() => actions.collection({
              title: item.name,
              subtitle: item.comment || `${item.songCount} ${item.songCount === 1 ? 'faixa' : 'faixas'}`,
              coverArt: item.coverArt,
              playlistId: item.id,
              icon: 'playlist',
              load: async () => {
                if (!client || !profile) return [];
                const detail = await client.getPlaylist(item.id);
                const { musicPlaylist } = await import('../../data/podcast-filter');
                const { toTrack } = await import('../../data/library');
                return musicPlaylist(detail.entry ?? []).entries.map((s) => toTrack(s, profile, client));
              },
            })}
            delayLongPress={320}
            style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.65 : 1 }]}
          >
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
          : <Message icon="playlist" title="Nenhuma playlist" detail="Toque em Nova playlist acima para criar a primeira." />}
      />

      {creating ? (
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#000A' }]} onPress={() => setCreating(false)} />
          <View style={styles.modalCenter} pointerEvents="box-none">
            <SafeAreaView style={{ width: '100%', maxWidth: 440, paddingHorizontal: 16 }}>
              <Panel>
                <View style={styles.modalHeader}>
                  <Text accessibilityRole="header" style={[common.heading, { color: theme.ink, flex: 1 }]}>Nova playlist</Text>
                  <IconButton name="close" label="Fechar" onPress={() => setCreating(false)} />
                </View>
                <TextInput
                  autoFocus
                  value={newName}
                  onChangeText={setNewName}
                  placeholder="Nome da playlist"
                  placeholderTextColor={theme.muted}
                  accessibilityLabel="Nome da nova playlist"
                  onSubmitEditing={() => void handleCreate()}
                  style={[styles.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.ink }]}
                />
                <Action
                  label={saving ? 'Criando…' : 'Criar playlist'}
                  icon="plus"
                  disabled={saving || !newName.trim()}
                  onPress={() => void handleCreate()}
                />
              </Panel>
            </SafeAreaView>
          </View>
        </View>
      ) : null}
    </View>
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
  const nav = useNav();
  const actions = useActions();
  const { isStarred, annotationVersion } = useDiscoteca();
  const { downloads, offlineTracks, pendingTracks, downloadsLoaded, downloadsError, track: now, play } = useMediaLibrary();
  const sort = nav.downloadsSort;
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  const sortedOffline = useMemo(
    () => sortTracks(offlineTracks, sort, { isStarred }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- annotationVersion invalidates live starred overlay
    [annotationVersion, isStarred, offlineTracks, sort],
  );
  const filteredOffline = useMemo(
    () => filterTracksLocally(sortedOffline, filterQuery),
    [filterQuery, sortedOffline],
  );
  const playTrack = useCallback((track: MediaTrack) => void play(track, filteredOffline), [filteredOffline, play]);
  const items = useMemo(
    () => (filterQuery.trim() ? filteredOffline : [...pendingTracks, ...filteredOffline]),
    [filterQuery, filteredOffline, pendingTracks],
  );
  const extraData = useMemo(() => ({ downloads, annotationVersion }), [downloads, annotationVersion]);

  const summary = offlineTracks.length
    ? [`${offlineTracks.length} ${offlineTracks.length === 1 ? 'arquivo' : 'arquivos'} offline`, collectionDownloadSize(offlineTracks)].filter(Boolean).join(' · ')
    : undefined;

  return (
    <View style={styles.fill}>
      {offlineTracks.length > 1 ? (
        <>
          <QuickFilterBar
            query={filterQuery}
            onChange={setFilterQuery}
            open={filterOpen}
            onToggle={() => setFilterOpen((v) => !v)}
            placeholder="Filtrar downloads…"
            count={filteredOffline.length}
            total={sortedOffline.length}
          />
          <TrackSortBar sort={sort} onChange={nav.setDownloadsSort} />
        </>
      ) : null}
      <FlatList
        data={items}
        keyExtractor={track => track.id}
        extraData={extraData}
        contentContainerStyle={{ paddingBottom: 24 }}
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
          return (
            <TrackRow
              track={item}
              subtitle={subtitle}
              current={now?.id === item.id}
              download={state}
              disabled={!ready && !!subtitle && state?.status !== 'error'}
              onPress={ready ? playTrack : actions.track}
              onMore={actions.track}
            />
          );
        }}
        ListEmptyComponent={downloadsLoaded
          ? filterQuery.trim()
            ? <Message icon="search" title="Sem resultados no filtro" detail="Limpe o filtro para ver todos os downloads." />
            : <Message icon="download" title="Nenhum download" detail="Segure uma faixa ou álbum e escolha Baixar para ouvir sem internet." />
          : <RowSkeletons count={4} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  genreRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  pinsRow: { paddingHorizontal: pagePadding, gap: 8 },
  pinPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 6,
    paddingRight: 10,
    minHeight: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chips: { paddingHorizontal: pagePadding, gap: 8, paddingBottom: 10 },
  favButtons: { flexDirection: 'row', gap: 10, paddingHorizontal: pagePadding, paddingTop: 4 },
  sorts: { flexDirection: 'row', gap: 4, paddingHorizontal: pagePadding - 8, paddingBottom: 8 },
  sort: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, justifyContent: 'center' },
  listRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: pagePadding },
  modalCenter: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
});

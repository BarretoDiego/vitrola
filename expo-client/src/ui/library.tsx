import { memo, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator, Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDiscoteca } from '../data';
import { useHomelabPodcasts, type PodcastEpisode, type PodcastShow } from '../data/podcasts';
import { useMediaLibrary, type MediaTrack } from '../media';
import { collectionDownloadSize, downloadSize } from './download-size';
import { Action, Artwork, Horizon, Icon, IconButton, Panel, common, formatTime, type IconName, usePalette } from './primitives';

const sections = [
  {id: 'tracks', title: 'Músicas', icon: 'music'},
  {id: 'albums', title: 'Álbuns', icon: 'album'},
  {id: 'artists', title: 'Artistas', icon: 'artist'},
  {id: 'playlists', title: 'Playlists', icon: 'playlist'},
  {id: 'radios', title: 'Rádios', icon: 'radio'},
  {id: 'podcasts', title: 'Podcasts', icon: 'podcast'},
  {id: 'catalog', title: 'Curadoria', icon: 'library'},
] as const satisfies ReadonlyArray<{id: string; title: string; icon: IconName}>;
export type CatalogSection = (typeof sections)[number]['id'];

export type Collection = {
  id: string;
  title: string;
  description?: string;
  artworkUri?: string;
  artworkHeaders?: Record<string, string>;
  icon: IconName;
  tracks: MediaTrack[];
  podcastShowId?: string;
};

const matches = (query: string, values: (string | undefined)[]) =>
  normalize(values.filter(Boolean).join(' ')).includes(query);
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim();

function groupTracks(tracks: MediaTrack[], field: 'artist' | 'album', icon: IconName) {
  const groups = new Map<string, Collection>();
  for (const track of tracks) {
    const artist = track.albumArtist || track.artist;
    const title = icon === 'podcast' ? track.album ?? artist ?? 'Episódios' : field === 'artist' ? artist : track.album;
    if (!title) continue;
    const id = field === 'album' && icon !== 'podcast' ? `${normalize(artist ?? '')}:${normalize(title)}` : normalize(title);
    let group = groups.get(id);
    if (!group) {
      group = { id, title, description: icon === 'album' ? artist : undefined, tracks: [],
        artworkUri: track.artworkUri, artworkHeaders: track.artworkHeaders, icon };
      groups.set(id, group);
    } else if (!group.artworkUri && track.artworkUri) {
      group.artworkUri = track.artworkUri;
      group.artworkHeaders = track.artworkHeaders;
    }
    group.tracks.push(track);
  }
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
}

function joinTracks(tracks: MediaTrack[], catalog: MediaTrack[]) {
  const key = (item: MediaTrack) => normalize([item.artist ?? '', item.album ?? '', item.title].join('\0'));
  const known = new Set(tracks.map(key));
  return [...tracks, ...catalog.filter((item) => !known.has(key(item)))];
}

const sectionTitle = (section: CatalogSection) => sections.find((entry) => entry.id === section)?.title ?? 'Biblioteca';

export function Browser({page, section, collection, browse, setCollection, openSettings, visible}: {
  page: 'home' | 'search' | 'library' | 'downloads';
  section: CatalogSection;
  collection: Collection | null;
  browse: (section: CatalogSection) => void;
  setCollection: (collection: Collection | null) => void;
  openSettings: () => void;
  visible: boolean;
}) {
  const theme = usePalette();
  const {tracks, catalogTracks, radios, podcasts, playlists, profile, status, refresh, loading, error, storage} = useDiscoteca();
  const remotePodcasts = useHomelabPodcasts(profile, visible && ((page === 'library' && section === 'podcasts') || page === 'search'));
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const combined = useMemo(() => joinTracks(tracks, catalogTracks), [tracks, catalogTracks]);
  const albumGroups = useMemo(() => groupTracks(combined, 'album', 'album'), [combined]);
  const artistGroups = useMemo(() => groupTracks(combined, 'artist', 'artist'), [combined]);
  const remoteEpisodes = useMemo(
    () => new Map(remotePodcasts.shows.flatMap(show => show.episodes.map(episode => [episode.track.id, episode] as const))),
    [remotePodcasts.shows],
  );
  const episodeTracks = useMemo(() => [...remoteEpisodes.values()].map(episode => episode.track), [remoteEpisodes]);
  const podcastTracks = remotePodcasts.supported ? episodeTracks : podcasts;
  const podcastGroups = useMemo(() => remotePodcasts.supported
    ? remotePodcasts.shows.map((show): Collection => ({
      id: `homelab:${show.id}`, podcastShowId: show.id, title: show.title, artworkUri: show.coverUri,
      icon: 'podcast', tracks: show.episodes.map(({track}) => track), description: episodeCount(show.episodes.length),
    }))
    : groupTracks(podcasts, 'album', 'podcast'), [podcasts, remotePodcasts.shows, remotePodcasts.supported]);
  const playlistGroups: Collection[] = useMemo(() => playlists.map((playlist) => ({
    id: playlist.id, title: playlist.name, description: playlist.description,
    artworkUri: playlist.tracks.find((track) => track.artworkUri)?.artworkUri, icon: 'playlist',
    tracks: playlist.tracks,
  })), [playlists]);
  const searched = useMemo(() => {
    const needle = normalize(deferredQuery);
    if (!needle) return [];
    return [...combined, ...radios, ...podcastTracks].filter((track) => matches(needle, [track.title, track.artist, track.album]));
  }, [combined, deferredQuery, podcastTracks, radios]);
  const podcastActions = {
    episodes: remoteEpisodes,
    pending: remotePodcasts.pending,
    failed: remotePodcasts.requestFailed,
    prepare: remotePodcasts.prepare,
  };
  const podcastError = remotePodcasts.error ? (
    <Panel>
      <Text selectable accessibilityLiveRegion="polite" style={[common.body, {color: theme.danger}]}>{remotePodcasts.error}</Text>
      <Action label="Atualizar podcasts" icon="refresh" onPress={() => void remotePodcasts.refresh()} secondary />
    </Panel>
  ) : null;

  if (collection) {
    if (collection.podcastShowId) {
      const show = remotePodcasts.shows.find(({id}) => id === collection.podcastShowId);
      if (show) {
        return <PodcastProgram key={show.id} show={show} back={() => setCollection(null)} actions={podcastActions}
          error={podcastError} refreshing={remotePodcasts.loading} refresh={() => void remotePodcasts.refresh()} />;
      }
    }
    return <TrackList key={collection.id} items={collection.tracks}
      header={<CollectionHeader collection={collection} back={() => setCollection(null)} />}
      empty={<Empty icon={collection.icon} title="Coleção vazia" detail="As faixas aparecem aqui quando a coleção for preenchida." />} />;
  }

  if (page === 'downloads') return <Downloads podcastTracks={podcastTracks} />;

  if (page === 'search') {
    return (
      <TrackList items={searched} podcastActions={podcastActions} header={
        <View style={styles.stack}>
          <Text accessibilityRole="header" style={[common.title, {color: theme.ink}]}>Buscar</Text>
          <SearchField query={query} setQuery={setQuery} />
        </View>
      } empty={normalize(deferredQuery) ?
        <Empty icon="search" title="Nenhum resultado" detail="Tente outro título, álbum ou artista." /> :
        <Empty icon="search" title="O que você quer ouvir?" detail="Procure por faixa, artista, álbum, rádio ou podcast." />}
      />
    );
  }

  if (page === 'home') {
    const spotlight = albumGroups.find((album) => album.artworkUri && album.tracks.some(({source}) => source))
      ?? albumGroups.find((album) => album.artworkUri) ?? albumGroups[0];
    const counts = {
      tracks: tracks.length, albums: albumGroups.length, artists: artistGroups.length,
      playlists: playlists.length, radios: radios.length, podcasts: podcastTracks.length, catalog: catalogTracks.length,
    };
    return (
      <ScrollView style={styles.fill} contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.page, {gap: 20}]}>
        <Hero name={profile?.name} status={status} connected={!!profile} onConnect={openSettings} />
        {error && profile && (
          <Panel>
            <Text selectable style={[common.body, {color: theme.danger}]}>{error}</Text>
            <Action label="Tentar novamente" icon="refresh" onPress={() => void refresh()} disabled={loading} secondary />
          </Panel>
        )}
        {spotlight ? <Spotlight key={spotlight.id} album={spotlight} open={() => setCollection(spotlight)} /> : null}
        {albumGroups.length > 1 ? (
          <AlbumShelf albums={albumGroups.filter(({id}) => id !== spotlight?.id).slice(0, 6)} open={setCollection} showAll={() => browse('albums')} />
        ) : null}
        <View style={styles.stack}>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Explorar</Text>
          <View style={styles.categoryGrid}>
            {sections.filter(({id}) => id !== 'catalog' || catalogTracks.length > 0).map(({id, title, icon}, index) => (
              <Pressable key={id} accessibilityRole="button" onPress={() => browse(id)}
                accessibilityLabel={status === 'online' ? `${title}, ${counts[id]}` : title}
                style={({pressed}) => [styles.category, {borderColor: theme.border, backgroundColor: theme.surface, opacity: pressed ? 0.68 : 1}]}>
                <View style={[styles.categoryIcon, {backgroundColor: theme.tones[index % 3][0]}]}>
                  <Icon name={icon} color={theme.tones[index % 3][1]} size={19} />
                </View>
                <View style={styles.grow}>
                  <Text style={{fontWeight: '700', color: theme.ink, fontSize: 13}}>{title}</Text>
                  {profile && status === 'online' ? <Text style={[styles.categoryCount, {color: theme.muted}]}>{counts[id].toLocaleString('pt-BR')}</Text> : null}
                </View>
                <Icon name="more" color={theme.muted} size={14} />
              </Pressable>
            ))}
          </View>
        </View>
        {storage ? <ServerStorage value={storage} /> : null}
        {playlistGroups.length > 0 ? (
          <View style={styles.stack}>
            <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Playlists</Text>
            {playlistGroups.slice(0, 4).map((item) => <CollectionRow key={item.id} item={item} open={() => setCollection(item)} />)}
          </View>
        ) : null}
        {tracks.length > 0 ? <HomePicks items={tracks} /> : null}
      </ScrollView>
    );
  }

  const libraryHeader = (
    <View style={styles.stack}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[common.title, {color: theme.ink, flexShrink: 1}]}>Biblioteca</Text>
        {profile
          ? <IconButton name="refresh" label={section === 'podcasts' && profile.discotecaUrl ? 'Atualizar podcasts' : 'Atualizar biblioteca'}
              onPress={() => void (section === 'podcasts' && profile.discotecaUrl ? remotePodcasts.refresh() : refresh())}
              disabled={section === 'podcasts' && profile.discotecaUrl ? remotePodcasts.loading : loading} />
          : <Action label="Conectar" icon="cloud" onPress={openSettings} secondary />}
      </View>
      <View accessibilityRole="tablist" style={styles.chips}>
        {sections.filter(({id}) => id !== 'catalog' || catalogTracks.length > 0).map(({id, title}) => {
          const active = section === id;
          return (
            <Pressable key={id} accessibilityRole="tab" accessibilityState={{selected: active}}
              onPress={() => { setEditing(false); browse(id); }}
              style={({pressed}) => [styles.chip,
                {backgroundColor: active ? theme.accentSoft : theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1}]}>
              <Text style={{color: active ? theme.accent : theme.muted, fontWeight: '700', fontSize: 13}}>{title}</Text>
            </Pressable>
          );
        })}
      </View>
      {!(section === 'podcasts' && remotePodcasts.supported) && (status === 'offline' || (error && profile)) && (
        <Text accessibilityLiveRegion="polite" selectable style={[common.body, {color: theme.danger}]}>
          {error ?? 'Servidor indisponível. Faixas baixadas estão em Downloads.'}
        </Text>
      )}
      {section === 'podcasts' ? podcastError : null}
      {section === 'playlists' && status === 'online' ? (
        <Action label={editing ? 'Fechar edição' : 'Nova playlist'} icon={editing ? 'close' : 'plus'} onPress={() => setEditing(!editing)} secondary />
      ) : null}
    </View>
  );
  const empty = loading
    ? <Loading />
    : !profile
      ? <Empty icon="cloud" title="Conecte sua biblioteca" detail="Use o endereço e as credenciais do seu servidor para acessar as mídias."
          action={<Action label="Configurar servidor" onPress={openSettings} />} />
      : (
        <Empty icon={sections.find(({id}) => id === section)?.icon ?? 'library'}
          title={`Sem itens em ${sectionTitle(section).toLocaleLowerCase('pt-BR')}`}
          detail={section === 'tracks' ? 'As faixas aparecem aqui após a indexação no servidor.' : undefined} />
      );
  if (section === 'playlists' && editing && status === 'online') {
    return <PlaylistEditor tracks={tracks} onClose={() => setEditing(false)} />;
  }
  if (section === 'podcasts' && (remotePodcasts.supported || (remotePodcasts.loading && !podcastGroups.length))) {
    return <CollectionGrid key={section} items={podcastGroups} header={libraryHeader} open={setCollection}
      empty={remotePodcasts.loading
        ? <Loading label="Carregando podcasts" />
        : <Empty icon="podcast" title="Nenhum programa no homelab" detail="Os programas ficam disponíveis após a indexação no servidor." />} />;
  }
  if (section === 'albums' || section === 'artists' || section === 'playlists' || (section === 'podcasts' && podcastGroups.length > 0)) {
    const groups = section === 'albums' ? albumGroups : section === 'artists' ? artistGroups : section === 'playlists' ? playlistGroups : podcastGroups;
    return <CollectionGrid key={section} items={groups} header={libraryHeader} empty={empty} open={setCollection} />;
  }
  const items = section === 'radios' ? radios : section === 'podcasts' ? podcasts : section === 'catalog' ? catalogTracks : tracks;
  return <TrackList key={section} items={items} header={libraryHeader} empty={empty} />;
}

const episodeCount = (count: number) => `${count.toLocaleString('pt-BR')} ${count === 1 ? 'episódio' : 'episódios'}`;

type PodcastActions = {
  episodes: ReadonlyMap<string, PodcastEpisode>;
  pending: ReadonlySet<string>;
  failed: ReadonlySet<string>;
  prepare: (episode: PodcastEpisode) => Promise<void>;
};

function PodcastProgram({show, back, actions, error, refreshing, refresh}: {
  show: PodcastShow;
  back: () => void;
  actions: PodcastActions;
  error: ReactNode;
  refreshing: boolean;
  refresh: () => void;
}) {
  const theme = usePalette();
  const [query, setQuery] = useState('');
  const needle = normalize(useDeferredValue(query));
  const items = useMemo(() => show.episodes
    .filter(({track}) => matches(needle, [track.title]))
    .map(({track}) => track), [needle, show.episodes]);
  const readyCount = show.episodes.filter(({status}) => status === 'ready').length;
  const totalSize = useMemo(() => collectionDownloadSize(show.episodes.map(({track}) => track)), [show.episodes]);
  return <TrackList items={items} podcastActions={actions} refreshing={refreshing} refresh={refresh} header={
    <View style={styles.stack}>
      <View style={[styles.titleRow, {justifyContent: 'flex-start'}]}>
        <IconButton name="back" label="Voltar aos podcasts" onPress={back} />
        <Text style={[common.body, styles.grow, {color: theme.muted}]}>Podcasts</Text>
        <IconButton name="refresh" label="Atualizar episódios" onPress={refresh} disabled={refreshing} />
      </View>
      <View style={[styles.collectionBanner, {backgroundColor: theme.surface, borderColor: theme.border, overflow: 'hidden'}]}>
        <LinearGradient colors={theme.nav} start={{x: 0, y: 0}} end={{x: 1, y: 1}}
          style={StyleSheet.absoluteFill} pointerEvents="none" />
        <Artwork size={86} uri={show.coverUri} seed={show.title} icon="podcast" />
        <View style={[styles.grow, {gap: 5}]}>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>{show.title}</Text>
          <Text style={[common.body, {color: theme.muted}]}>{[episodeCount(show.episodes.length), totalSize].filter(Boolean).join(' · ')}</Text>
          {readyCount > 0 ? <Text style={{color: theme.accent, fontSize: 12, fontWeight: '700'}}>
            {readyCount.toLocaleString('pt-BR')} no homelab
          </Text> : null}
        </View>
      </View>
      {error}
      {show.episodes.length ? <SearchField query={query} setQuery={setQuery} placeholder="Buscar neste programa" /> : null}
      {needle ? <Text style={[common.body, {color: theme.muted}]}>{episodeCount(items.length)}</Text> : null}
    </View>
  } empty={needle
    ? <Empty icon="search" title="Nenhum episódio encontrado" action={<Action label="Limpar busca" onPress={() => setQuery('')} secondary />} />
    : <Empty icon="podcast" title="Nenhum episódio no acervo" />} />;
}

function ServerStorage({value}: {value: NonNullable<ReturnType<typeof useDiscoteca>['storage']>}) {
  const theme = usePalette();
  const used = Math.min(100, Math.max(0, Math.round(value.usedBytes / value.totalBytes * 100)));
  const format = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1});
  const gb = (bytes: number) => format.format(bytes / 1_000_000_000);
  return (
    <Panel>
      <View style={common.row}>
        <Icon name="cloud" color={theme.accent} />
        <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Armazenamento no servidor</Text>
      </View>
      {value.trackCount !== null ? (
        <Text style={[common.body, {color: theme.ink, fontWeight: '700'}]}>
          {format.format(value.trackCount)} {value.trackCount === 1 ? 'faixa' : 'faixas'} no servidor
        </Text>
      ) : null}
      <View accessibilityRole="progressbar" accessibilityLabel="Volume usado" accessibilityValue={{now: used, min: 0, max: 100}}
        style={{height: 6, borderRadius: 3, backgroundColor: theme.elevated, overflow: 'hidden'}}>
        <View style={{height: '100%', width: `${used}%`, backgroundColor: theme.accent}} />
      </View>
      <Text style={[common.body, {color: theme.muted}]}>{gb(value.freeBytes)} GB livres de {gb(value.totalBytes)} GB</Text>
    </Panel>
  );
}

function Hero({name, connected, status, onConnect}: {
  name?: string;
  connected: boolean;
  status: ReturnType<typeof useDiscoteca>['status'];
  onConnect: () => void;
}) {
  const theme = usePalette();
  const available = connected && status === 'online';
  if (connected) {
    return (
      <View style={styles.homeIntro}>
        <Text accessibilityRole="header" style={[styles.heroTitle, {color: theme.ink}]}>Sua Discoteca</Text>
        <View style={styles.connection}>
          <View style={[styles.connectionDot, {backgroundColor: available ? theme.online : theme.accent}]} />
          <Text numberOfLines={1} style={[styles.connectionText, {color: theme.muted}]}>
            {available ? name ?? 'Biblioteca conectada' : status === 'loading' ? 'Atualizando biblioteca…' : 'Biblioteca offline'}
          </Text>
        </View>
      </View>
    );
  }
  return (
    <LinearGradient colors={theme.hero} start={{x: 0, y: 0.14}} end={{x: 1, y: 1}} style={[styles.hero, {borderColor: theme.border}]}>
      <Horizon />
      <View style={styles.heroContent}>
        <Text accessibilityRole="header" style={[styles.heroTitle, {color: theme.ink}]}>Sua Discoteca</Text>
        <Text style={[common.body, {color: theme.muted, maxWidth: 192}]}>Músicas, rádios e podcasts do seu servidor.</Text>
        <View style={styles.actions}>
          <Action label="Conectar ao servidor" icon="cloud" onPress={onConnect} />
        </View>
      </View>
    </LinearGradient>
  );
}

function Spotlight({album, open}: {album: Collection; open: () => void}) {
  const theme = usePalette();
  const {play} = useMediaLibrary();
  const queue = album.tracks.filter(({source}) => source);
  const [coverLoaded, setCoverLoaded] = useState(false);
  return (
    <View style={[styles.spotlight, {borderColor: theme.border, backgroundColor: theme.feature}]}>
      <Horizon />
      {album.artworkUri ? (
        <Image source={{uri: album.artworkUri, headers: album.artworkHeaders}} contentFit="cover"
          onLoad={() => setCoverLoaded(true)} accessible={false} importantForAccessibility="no"
          transition={140} style={styles.featureImage} />
      ) : null}
      <LinearGradient colors={[theme.feature, theme.feature, `${theme.feature}08`]}
        locations={coverLoaded ? [0, 0.31, 1] : [0, 0.12, 1]}
        start={{x: 0, y: 0.5}} end={{x: 1, y: 0.15}} pointerEvents="none" style={StyleSheet.absoluteFill} />
      <LinearGradient colors={[`${theme.feature}00`, theme.feature]} locations={[0.48, 1]}
        pointerEvents="none" style={StyleSheet.absoluteFill} />
      <View style={styles.featureBody}>
        <Text style={[styles.spotLabel, {color: theme.accent}]}>Álbum em destaque</Text>
        <Text accessibilityRole="header" numberOfLines={3} style={[styles.featureTitle, {color: theme.ink}]}>{album.title}</Text>
        {album.description ? <Text numberOfLines={2} style={[common.body, {color: theme.muted}]}>{album.description}</Text> : null}
        <View style={[styles.actions, {marginTop: 9}]}>
          {queue.length ? <Action label="Ouvir" icon="play" warm onPress={() => void play(queue[0], queue)} /> : null}
          <Action label="Ver álbum" icon={queue.length ? undefined : 'more'} onPress={open} secondary={queue.length > 0} />
        </View>
      </View>
    </View>
  );
}

function AlbumShelf({albums, open, showAll}: {albums: Collection[]; open: (album: Collection) => void; showAll: () => void}) {
  const theme = usePalette();
  return (
    <View style={styles.stack}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[common.heading, styles.grow, {color: theme.ink}]}>Álbuns da biblioteca</Text>
        <IconButton name="more" label="Ver todos os álbuns" onPress={showAll} active />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf}>
        {albums.map((album) => (
          <Pressable key={album.id} accessibilityRole="button" onPress={() => open(album)}
            style={({pressed}) => [styles.shelfItem, {opacity: pressed ? 0.7 : 1}]}>
            <Artwork size={112} uri={album.artworkUri} headers={album.artworkHeaders} seed={album.title} icon="album" />
            <Text numberOfLines={2} style={{color: theme.ink, fontWeight: '700', fontSize: 13}}>{album.title}</Text>
            {album.description ? <Text numberOfLines={1} style={{color: theme.muted, fontSize: 12}}>{album.description}</Text> : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function SearchField({query, setQuery, placeholder}: {query: string; setQuery: (query: string) => void; placeholder?: string}) {
  const theme = usePalette();
  return (
    <View style={[styles.search, {backgroundColor: theme.surface, borderColor: theme.border}]}>
      <Icon name="search" color={theme.muted} />
      <TextInput
        autoCorrect={false} placeholder={placeholder ?? 'Músicas, artistas e mais'} accessibilityLabel={placeholder ?? 'Buscar na biblioteca'}
        placeholderTextColor={theme.muted} returnKeyType="search" value={query} onChangeText={setQuery}
        style={{flex: 1, minWidth: 0, fontSize: 16, color: theme.ink, paddingVertical: 10}} />
      {query ? <IconButton name="close" label="Limpar busca" onPress={() => setQuery('')} /> : null}
    </View>
  );
}

function CollectionHeader({collection, back}: {collection: Collection; back: () => void}) {
  const theme = usePalette();
  const {play, downloads} = useMediaLibrary();
  const playable = collection.tracks.filter((track) => track.source || downloads[track.id]?.status === 'ready');
  return (
    <View style={styles.stack}>
      <View style={[styles.actions, {alignItems: 'center'}]}>
        <IconButton name="back" label="Voltar à biblioteca" onPress={back} />
        <Text style={{color: theme.muted, fontSize: 13, fontWeight: '600'}}>Biblioteca</Text>
      </View>
      <View style={[styles.collectionBanner, {backgroundColor: theme.surface, borderColor: theme.border}]}>
        <Artwork uri={collection.artworkUri} headers={collection.artworkHeaders}
          seed={collection.title} icon={collection.icon} size={94} round={collection.icon === 'artist'} />
        <View style={[styles.grow, {gap: 5}]}>
          <Text accessibilityRole="header" style={[common.title, {color: theme.ink}]}>{collection.title}</Text>
          <Text style={[common.body, {color: theme.muted}]}>
            {[collection.description, `${collection.tracks.length} ${collection.tracks.length === 1 ? 'faixa' : 'faixas'}`, collectionDownloadSize(collection.tracks)].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>
      {playable.length > 0 ? (
        <View style={styles.actions}><Action label="Reproduzir coleção" icon="play" onPress={() => void play(playable[0], playable)} /></View>
      ) : null}
    </View>
  );
}

function CollectionGrid({items, header, empty, open}: {items: Collection[]; header: ReactNode; empty: ReactNode; open: (item: Collection) => void}) {
  const theme = usePalette();
  const {width, height} = useWindowDimensions();
  const {left, right} = useSafeAreaInsets();
  const railWidth = width >= 780 && width > height ? 166 : 0;
  const contentWidth = Math.min(920, width - railWidth - left - right) - 26;
  const columns = Math.max(1, Math.min(5, Math.floor(contentWidth / 130)));
  const cardWidth = Math.floor((contentWidth - (columns - 1) * 7) / columns);
  const coverWidth = Math.max(54, Math.min(176, cardWidth - 18));
  return (
    <FlatList key={columns} data={items} numColumns={columns} keyExtractor={(item) => item.id}
      contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}
      columnWrapperStyle={columns > 1 ? styles.columns : undefined}
      ListHeaderComponent={<View style={styles.header}>{header}</View>}
      ListEmptyComponent={<View>{empty}</View>}
      renderItem={({item}) => {
        const total = collectionDownloadSize(item.tracks);
        return <Pressable accessibilityRole="button" onPress={() => open(item)}
          style={({pressed}) => [styles.card, {
            width: cardWidth, backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.65 : 1,
          }]}>
          <View style={styles.center}><Artwork size={coverWidth} uri={item.artworkUri} headers={item.artworkHeaders}
            seed={item.title} round={item.icon === 'artist'} icon={item.icon} /></View>
          <View>
            <Text style={{color: theme.ink, fontSize: 14, fontWeight: '800'}} numberOfLines={2}>{item.title}</Text>
            <Text style={{color: theme.muted, fontSize: 12}} numberOfLines={1}>
              {item.description ?? `${item.tracks.length} ${item.tracks.length === 1 ? 'faixa' : 'faixas'}`}
            </Text>
            {total ? <Text style={{color: theme.muted, fontSize: 11}}>{total}</Text> : null}
          </View>
        </Pressable>;
      }} />
  );
}

function CollectionRow({item, open}: {item: Collection; open: () => void}) {
  const theme = usePalette();
  return (
    <Pressable accessibilityRole="button" onPress={open}
      style={({pressed}) => [styles.row, {backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.65 : 1}]}>
      <Artwork size={48} uri={item.artworkUri} headers={item.artworkHeaders} seed={item.title} icon={item.icon} />
      <View style={styles.grow}>
        <Text style={{color: theme.ink, fontWeight: '700', fontSize: 15}}>{item.title}</Text>
        <Text style={[common.body, {color: theme.muted}]} numberOfLines={2}>
          {[item.description ?? `${item.tracks.length} faixas`, collectionDownloadSize(item.tracks)].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Icon name="more" size={18} color={theme.muted} />
    </Pressable>
  );
}

function HomePicks({items}: {items: MediaTrack[]}) {
  const theme = usePalette();
  const media = useMediaLibrary();
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Faixas da biblioteca</Text>
      {items.slice(0, 4).map((item) =>
        <TrackRow key={item.id} track={item} playable download={media.downloads[item.id]} current={media.track?.id === item.id}
          play={() => void media.play(item, items)}
          manage={() => {
            if (media.downloads[item.id]?.status === 'ready') confirmRemove(() => void media.removeDownload(item.id));
            else if (media.downloads[item.id]?.status === 'queued' || media.downloads[item.id]?.status === 'downloading') void media.cancelDownload(item.id);
            else void media.downloadTrack(item);
          }} />,
      )}
    </View>
  );
}

function Loading({label = 'Carregando biblioteca'}: {label?: string}) {
  const theme = usePalette();
  return <View style={styles.empty} accessibilityRole="progressbar" accessibilityLabel={label}><ActivityIndicator color={theme.accent} /></View>;
}

function Empty({icon, title, detail, action}: {icon: IconName; title: string; detail?: string; action?: ReactNode}) {
  const theme = usePalette();
  return (
    <View style={styles.empty}>
      <View style={[styles.categoryIcon, {backgroundColor: theme.accentSoft}]}><Icon name={icon} color={theme.accent} /></View>
      <Text style={[common.heading, {color: theme.ink, textAlign: 'center'}]}>{title}</Text>
      {detail ? <Text style={[common.body, {color: theme.muted, textAlign: 'center', maxWidth: 300}]}>{detail}</Text> : null}
      {action}
    </View>
  );
}

function Downloads({podcastTracks}: {podcastTracks: MediaTrack[]}) {
  const theme = usePalette();
  const {tracks, podcasts} = useDiscoteca();
  const {downloads, offlineTracks, downloadsLoaded, downloadsError} = useMediaLibrary();
  const ids = useMemo(() => new Set(offlineTracks.map(({id}) => id)), [offlineTracks]);
  const unfinished = [...new Map([...tracks, ...podcasts, ...podcastTracks].map(track => [track.id, track])).values()]
    .filter(({id}) => !!downloads[id] && !ids.has(id));
  return (
    <TrackList offline items={[...unfinished, ...offlineTracks]}
      header={<View style={styles.stack}>
        <Text accessibilityRole="header" style={[common.title, {color: theme.ink}]}>Downloads</Text>
        <Text style={[common.body, {color: theme.muted}]}>
          {offlineTracks.length > 0
            ? [`${offlineTracks.length} ${offlineTracks.length === 1 ? 'arquivo disponível' : 'arquivos disponíveis'} offline`, collectionDownloadSize(offlineTracks)].filter(Boolean).join(' · ')
            : 'Músicas e podcasts disponíveis sem conexão'}
        </Text>
        {downloadsError ? <Text selectable style={[common.body, {color: theme.danger}]}>{downloadsError}</Text> : null}
      </View>}
      empty={downloadsLoaded
        ? <Empty icon="download" title="Nenhum download" detail="Use o botão de download ao lado de uma faixa ou episódio para ouvir sem internet." />
        : <Loading />}
    />
  );
}

type Download = ReturnType<typeof useMediaLibrary>['downloads'][string];

function confirmRemove(remove: () => void) {
  Alert.alert('Remover download?', 'Você ainda pode ouvir a faixa pelo servidor quando estiver conectado.', [
    {text: 'Cancelar', style: 'cancel'}, {text: 'Remover', style: 'destructive', onPress: remove},
  ]);
}

function TrackList({items, header, empty, offline, podcastActions, refreshing, refresh}: {
  items: MediaTrack[]; header: ReactNode; empty: ReactNode; offline?: boolean;
  podcastActions?: PodcastActions; refreshing?: boolean; refresh?: () => void;
}) {
  const media = useMediaLibrary();
  const theme = usePalette();
  const [details, setDetails] = useState<MediaTrack | null>(null);
  const {downloads, track: now, play, downloadTrack, removeDownload, cancelDownload} = media;
  const queue = useMemo(() => items.filter((item) => downloads[item.id]?.status === 'ready' || (!offline && item.source)), [items, downloads, offline]);
  return (
    <>
    <FlatList data={items} keyExtractor={(track, index) => podcastActions?.episodes.has(track.id) ? track.id : `${track.id}-${index}`}
      keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}
      onRefresh={refresh} refreshing={refreshing}
      ListHeaderComponent={<View style={styles.header}>{header}</View>} ListEmptyComponent={<View>{empty}</View>}
      ItemSeparatorComponent={Separator}
      ListFooterComponent={media.error ? <Text selectable style={{color: theme.danger, paddingTop: 12}}>{media.error}</Text> : undefined}
      renderItem={({item}) => {
        const download = downloads[item.id];
        const episode = podcastActions?.episodes.get(item.id);
        return (
          <TrackRow track={item} playable={download?.status === 'ready' || (!offline && !!item.source)}
            download={download} current={now?.id === item.id} play={() => void play(item, episode ? [item] : queue)}
            details={() => setDetails(item)} episode={episode}
            homelabPending={podcastActions?.pending.has(item.id)} homelabFailed={podcastActions?.failed.has(item.id)}
            prepare={episode && podcastActions ? () => void podcastActions.prepare(episode) : undefined}
            manage={() => {
              if (download?.status === 'ready') confirmRemove(() => void removeDownload(item.id));
              else if (download?.status === 'downloading' || download?.status === 'queued') void cancelDownload(item.id);
              else void downloadTrack(item);
            }} />
        );
      }} />
    {details ? <TrackDetails track={details} episode={podcastActions?.episodes.get(details.id)} close={() => setDetails(null)} /> : null}
    </>
  );
}

function Separator() {
  return <View style={{height: 7}} />;
}

function trackMeta(track: MediaTrack) {
  return [track.artist, track.album === track.artist ? undefined : track.album, track.year, track.kind === 'preview' ? 'Prévia' : undefined]
    .filter(Boolean).join(' · ');
}

const episodeDate = new Intl.DateTimeFormat('pt-BR', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

function formattedDate(value: string | undefined) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? episodeDate.format(date) : undefined;
}

const TrackRow = memo(function TrackRow({track, playable, download, current, play, manage, details, episode, homelabPending, homelabFailed, prepare}: {
  track: MediaTrack; playable: boolean; download?: Download; current: boolean; play: () => void; manage: () => void;
  details?: () => void; episode?: PodcastEpisode; homelabPending?: boolean; homelabFailed?: boolean; prepare?: () => void;
}) {
  const theme = usePalette();
  const downloading = download?.status === 'queued' || download?.status === 'downloading';
  const ready = download?.status === 'ready';
  const credit = episode
    ? [formattedDate(episode.publishedAt), track.duration ? formatTime(track.duration) : undefined].filter(Boolean).join(' · ')
    : trackMeta(track);
  const size = download?.totalBytes && download.totalBytes > 0
    ? downloadSize({...track, size: download.totalBytes, sizeEstimated: false}) : downloadSize(track);
  const meta = [credit, size ?? (episode ? 'Tamanho indisponível' : undefined)].filter(Boolean).join(' · ');
  const serverFailed = episode?.status === 'error' || (homelabFailed && episode?.status === 'available');
  const serverWorking = homelabPending || episode?.status === 'queued' || episode?.status === 'downloading';
  let state = [track.genre, track.duration ? formatTime(track.duration) : undefined,
    track.kind === 'radio' ? 'Ao vivo' : !playable ? 'Somente no catálogo' : track.codec?.toUpperCase()]
    .filter(Boolean).join(' · ');
  if (episode) {
    state = episode.status === 'ready' ? 'Disponível no homelab'
      : serverFailed ? (homelabFailed ? 'Falha ao solicitar. Tente novamente.' : 'Falha no download do homelab')
      : homelabPending ? 'Solicitando download…'
      : episode.status === 'queued' ? 'Na fila do homelab'
      : episode.status === 'downloading' ? 'Baixando no homelab…'
      : 'Baixe no homelab para ouvir';
  }
  if (downloading) {
    state = download.progress == null ? (download.status === 'queued' ? 'Aguardando download no aparelho' : 'Salvando no aparelho…')
      : `Salvando no aparelho · ${Math.round(download.progress * 100)}%`;
  } else if (ready) {
    state = 'Disponível offline';
  } else if (download?.status === 'error') {
    state = download.error ?? 'Falha no download';
  }
  return (
    <View style={[styles.row, {backgroundColor: current ? theme.accentSoft : theme.surface, borderColor: theme.border}]}>
      <Pressable accessibilityRole="button" accessibilityLabel={playable ? `Reproduzir ${track.title}` : `Detalhes de ${track.title}`}
        accessibilityHint={meta || undefined} disabled={!playable && !details}
        onPress={playable ? play : details}
        style={({pressed}) => [styles.rowTarget, {opacity: pressed ? 0.68 : 1}]}>
        <Artwork size={46} uri={track.artworkUri} headers={track.artworkHeaders} seed={track.title} icon={track.kind === 'radio' ? 'radio' : track.kind === 'podcast' ? 'podcast' : 'music'} />
        <View style={styles.grow}>
          <Text style={{color: theme.ink, fontWeight: '700', fontSize: 14}} numberOfLines={2}>{track.title}</Text>
          {meta ? <Text style={{color: theme.muted, fontSize: 12}} numberOfLines={2}>{meta}</Text> : null}
          {state ? <Text accessibilityLiveRegion="polite"
            style={{color: download?.status === 'error' || (serverFailed && !ready) ? theme.danger : theme.muted, fontSize: 11}}>{state}</Text> : null}
        </View>
        {playable || (details && !episode) ? <Icon name={playable ? 'play' : 'info'} size={16} color={theme.accent} /> : null}
      </Pressable>
      {playable && details && !episode ? <IconButton name="info" label={`Detalhes de ${track.title}`} onPress={details} /> : null}
      {(track.download || download) && (
        <IconButton name={ready ? 'trash' : downloading ? 'stop' : 'download'}
          label={ready ? `Remover download de ${track.title}` : downloading ? `Cancelar download de ${track.title}` : `Baixar ${track.title} neste aparelho`}
          onPress={manage} />
      )}
      {episode && episode.status !== 'ready' && !ready && !downloading && prepare ? (
        serverWorking
          ? <View style={styles.rowIndicator} accessible accessibilityRole="progressbar" accessibilityLabel={state}>
              <ActivityIndicator color={theme.accent} size="small" />
            </View>
          : <IconButton name={serverFailed ? 'refresh' : 'cloudDownload'} color={theme.accent} active
              label={serverFailed ? `Tentar baixar ${track.title} no homelab novamente` : `Baixar ${track.title} no homelab`}
              onPress={prepare} />
      ) : null}
    </View>
  );
});

const metadataNumber = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1});

function TrackDetails({track, episode, close}: {track: MediaTrack; episode?: PodcastEpisode; close: () => void}) {
  const theme = usePalette();
  const meta = [
    [episode ? 'Programa' : 'Artista', track.artist],
    ['Publicado em', formattedDate(episode?.publishedAt)],
    ['Álbum', track.album],
    ['Ano', track.year],
    ['Gênero', track.genre],
    ['Faixa', track.trackNumber],
    ['Disco', track.discNumber],
    ['Duração', track.duration && formatTime(track.duration)],
    ['Formato', track.codec?.toUpperCase()],
    ['Taxa de amostragem', track.samplingRate && `${metadataNumber.format(track.samplingRate / 1000)} kHz`],
    ['Taxa de bits', track.bitRate && `${metadataNumber.format(track.bitRate)} kbps`],
    ['Profundidade', track.bitDepth && `${track.bitDepth} bits`],
    ['Canais de áudio', track.channelCount],
    [downloadSize(track)?.startsWith('≈') ? 'Tamanho estimado' : 'Tamanho', downloadSize(track)],
  ].filter(([, value]) => Boolean(value));
  return (
    <Modal animationType="slide" onRequestClose={close} presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.fill, {backgroundColor: theme.background}]}>
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[styles.page, {gap: 12, maxWidth: 620}]}>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={[common.heading, {color: theme.ink, flex: 1}]}>
              {track.kind === 'podcast' ? 'Detalhes do episódio' : 'Detalhes da faixa'}
            </Text>
            <IconButton name="close" label="Fechar detalhes" onPress={close} />
          </View>
          <View style={[styles.collectionBanner, {backgroundColor: theme.surface, borderColor: theme.border}]}>
            <Artwork uri={track.artworkUri} headers={track.artworkHeaders} seed={track.title} size={86}
              icon={track.kind === 'podcast' ? 'podcast' : track.kind === 'radio' ? 'radio' : 'music'} />
            <Text selectable numberOfLines={4} style={[common.title, {color: theme.ink, flex: 1}]}>{track.title}</Text>
          </View>
          {meta.length > 0 ? (
            <Panel>
              {meta.map(([label, value]) => (
                <View key={label} style={[styles.titleRow, {gap: 12}]}>
                  <Text style={[common.body, {color: theme.muted, flex: 1}]}>{label}</Text>
                  <Text selectable style={[common.body, {color: theme.ink, fontWeight: '700', maxWidth: '60%', textAlign: 'right'}]}>{value}</Text>
                </View>
              ))}
            </Panel>
          ) : (
            <Text style={[common.body, {color: theme.muted}]}>O servidor ainda não informou detalhes para este áudio.</Text>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function PlaylistEditor({tracks, onClose}: {tracks: MediaTrack[]; onClose: () => void}) {
  const {createPlaylist} = useDiscoteca();
  const theme = usePalette();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = tracks.filter((item) => matches(normalize(query), [item.title, item.artist, item.album]));

  async function submit() {
    if (saving || !name.trim()) return;
    setError(null);
    setSaving(true);
    try {
      await createPlaylist(name.trim(), selected);
      onClose();
    } catch {
      setError('Não foi possível criar a playlist. Confira a conexão e tente novamente.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <FlatList data={source} keyExtractor={(item) => item.id} extraData={selected}
      keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}
      ListHeaderComponent={
        <View style={styles.stack}>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={[common.title, {color: theme.ink, flexShrink: 1}]}>Nova playlist</Text>
            <IconButton name="close" label="Cancelar criação" onPress={onClose} disabled={saving} />
          </View>
          <TextInput value={name} onChangeText={setName} maxLength={80} placeholder="Nome da playlist" accessibilityLabel="Nome da playlist" placeholderTextColor={theme.muted}
            style={[styles.nameInput, {backgroundColor: theme.surface, borderColor: theme.border, color: theme.ink}]} />
          <View style={[styles.titleRow, {flexWrap: 'wrap'}]}>
            <Text style={[common.body, {color: theme.muted}]}>{selected.length} {selected.length === 1 ? 'faixa selecionada' : 'faixas selecionadas'}</Text>
            <Action label={saving ? 'Criando…' : 'Criar playlist'} icon="plus" onPress={() => void submit()} disabled={saving || !name.trim()} />
          </View>
          {error ? <Text selectable accessibilityLiveRegion="polite" style={{color: theme.danger}}>{error}</Text> : null}
          <SearchField query={query} setQuery={setQuery} />
        </View>
      }
      ListHeaderComponentStyle={styles.header} ItemSeparatorComponent={Separator}
      ListEmptyComponent={<Empty title="Nenhuma faixa encontrada" icon="search" />}
      renderItem={({item}) => {
        const active = selected.includes(item.id);
        return (
          <Pressable accessibilityRole="checkbox" accessibilityState={{checked: active}} onPress={() =>
            setSelected((previous) => active ? previous.filter((id) => id !== item.id) : [...previous, item.id])}
            style={({pressed}) => [styles.row, {padding: 9, backgroundColor: active ? theme.accentSoft : theme.surface,
              borderColor: theme.border, opacity: pressed ? 0.65 : 1}]}>
            <Artwork size={42} uri={item.artworkUri} seed={item.title} />
            <View style={styles.grow}>
              <Text style={{color: theme.ink, fontWeight: '700'}}>{item.title}</Text>
              <Text style={{color: theme.muted}}>{trackMeta(item)}</Text>
            </View>
            <Icon name={active ? 'check' : 'plus'} color={theme.accent} />
          </Pressable>
        );
      }} />
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  grow: {flex: 1, minWidth: 0, gap: 2},
  stack: {gap: 12, flexShrink: 1, minWidth: 0},
  page: {width: '100%', maxWidth: 920, alignSelf: 'center', padding: 13, paddingBottom: 20},
  header: {paddingBottom: 14},
  titleRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  chip: {borderRadius: 100, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 11, paddingVertical: 11},
  hero: {position: 'relative', overflow: 'hidden', borderRadius: 25, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth},
  heroContent: {padding: 21, gap: 9},
  heroTitle: {fontSize: 34, letterSpacing: -1.65, fontWeight: '800'},
  homeIntro: {gap: 4, paddingTop: 5, paddingHorizontal: 4},
  connection: {flexDirection: 'row', alignItems: 'center', gap: 7},
  connectionDot: {width: 7, height: 7, borderRadius: 5},
  connectionText: {fontSize: 13, fontWeight: '600', flexShrink: 1},
  categoryGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  category: {flexGrow: 1, flexBasis: '44%', minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 17, borderCurve: 'continuous', padding: 9},
  categoryCount: {fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums']},
  categoryIcon: {width: 36, height: 36, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center'},
  spotlight: {minHeight: 230, justifyContent: 'flex-end', borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden'},
  featureImage: {position: 'absolute', width: '76%', top: 0, bottom: 0, right: 0},
  featureBody: {paddingHorizontal: 19, paddingVertical: 17, maxWidth: 420, width: '80%', gap: 3},
  featureTitle: {fontSize: 27, letterSpacing: -0.95, fontWeight: '800'},
  spotLabel: {fontSize: 11, fontWeight: '800', letterSpacing: 0.65},
  shelf: {gap: 11},
  shelfItem: {width: 112, gap: 4},
  search: {minHeight: 52, paddingHorizontal: 11, borderRadius: 16, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, gap: 7, flexDirection: 'row', alignItems: 'center'},
  collectionBanner: {borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, borderCurve: 'continuous', padding: 12, alignItems: 'center', flexDirection: 'row', gap: 11},
  columns: {gap: 7},
  card: {borderWidth: StyleSheet.hairlineWidth, marginBottom: 8, padding: 8, borderRadius: 17, borderCurve: 'continuous', gap: 7, minWidth: 0},
  center: {alignItems: 'center'},
  row: {minHeight: 62, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, borderCurve: 'continuous', paddingRight: 6, paddingLeft: 8,
    gap: 6, flexDirection: 'row', alignItems: 'center'},
  rowTarget: {minWidth: 0, flex: 1, flexDirection: 'row', paddingVertical: 7, alignItems: 'center', gap: 9},
  rowIndicator: {width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  empty: {alignItems: 'center', justifyContent: 'center', padding: 23, gap: 10},
  nameInput: {minHeight: 48, padding: 12, borderRadius: 15, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, fontSize: 16},
});

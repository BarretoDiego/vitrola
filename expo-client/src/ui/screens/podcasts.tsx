import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useServerPodcasts } from '../../data/catalog';
import { useDiscoteca } from '../../data';
import { useHomelabPodcasts, type PodcastEpisode } from '../../data/podcasts';
import { useMediaLibrary, type MediaTrack } from '../../media';
import { useNav, type Route } from '../../nav';
import { useActions } from '../actions';
import { Cover, ErrorMessage, Header, Message, RowSkeletons, TrackCover, TrackRow, minTarget, pagePadding } from '../components';
import { CoverFlow, CoverFlowEmpty, useCoverFlowMode } from '../cover-flow';
import { Artwork, Icon, IconButton, usePalette } from '../primitives';
import { formatTime } from '../primitives';

type Episode = { track: MediaTrack; homelab?: PodcastEpisode };
export type Show = { id: string; title: string; coverUri?: string; coverArt?: string; episodes: Episode[] };

type PodcastsData = {
  shows: Show[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
  pending: ReadonlySet<string>;
  failed: ReadonlySet<string>;
  prepare: (episode: PodcastEpisode) => Promise<void>;
  activate: () => void;
};

const PodcastsContext = createContext<PodcastsData | null>(null);

/**
 * Podcasts are fetched only once a podcast screen asks for them. Shows come from the homelab
 * downloader when it is configured, otherwise from the OpenSubsonic server's own channels.
 */
export function PodcastsProvider({ children }: { children: ReactNode }) {
  const { profile } = useDiscoteca();
  const [active, setActive] = useState(false);
  const homelab = useHomelabPodcasts(profile, active, active);
  const server = useServerPodcasts(active && !!profile && !profile.paired && !homelab.supported && !homelab.loading);
  const activate = useCallback(() => setActive(true), []);

  const shows = useMemo<Show[]>(() => homelab.supported
    ? homelab.shows.map(show => ({
      id: `homelab:${show.id}`, title: show.title, coverUri: show.coverUri,
      episodes: show.episodes.map(episode => ({ track: episode.track, homelab: episode })),
    }))
    : (server.data ?? []).map(channel => ({
      id: channel.id, title: channel.title, coverArt: channel.coverArt, episodes: channel.episodes.map(track => ({ track })),
    })), [homelab.shows, homelab.supported, server.data]);

  const value = useMemo<PodcastsData>(() => ({
    shows, activate, prepare: homelab.prepare, pending: homelab.pending, failed: homelab.requestFailed,
    loading: homelab.loading || (!homelab.supported && server.loading),
    error: homelab.error ?? (homelab.supported ? null : server.error),
    refresh: () => { void homelab.refresh(); server.reload(); },
  }), [activate, homelab.error, homelab.loading, homelab.pending, homelab.prepare, homelab.refresh, homelab.requestFailed,
    homelab.supported, server.error, server.loading, server.reload, shows]);
  return <PodcastsContext.Provider value={value}>{children}</PodcastsContext.Provider>;
}

function usePodcasts() {
  const context = useContext(PodcastsContext);
  if (!context) throw new Error('PodcastsProvider ausente.');
  const { activate } = context;
  useEffect(() => activate(), [activate]);
  return context;
}

const count = (value: number) => `${value.toLocaleString('pt-BR')} ${value === 1 ? 'episódio' : 'episódios'}`;
const formatDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function dateOf(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? formatDate.format(date) : undefined;
}

function ShowCover({ show, size }: { show: Show; size: number }) {
  return show.coverUri ? <Artwork size={size} uri={show.coverUri} seed={show.title} icon="podcast" />
    : <Cover id={show.coverArt} size={size} seed={show.title} icon="podcast" />;
}

export function PodcastsSection() {
  const theme = usePalette();
  const nav = useNav();
  const podcasts = usePodcasts();
  const flow = useCoverFlowMode();
  if (flow.enabled) {
    if (!podcasts.shows.length) return <CoverFlowEmpty title="Nenhum podcast" loading={podcasts.loading} error={podcasts.error} retry={podcasts.refresh} />;
    return <CoverFlow items={podcasts.shows.map(show => ({
      id: show.id,
      title: show.title,
      subtitle: count(show.episodes.length),
      coverArt: show.coverArt,
      artworkUri: show.coverUri,
      icon: 'podcast',
      open: () => nav.push({ name: 'podcast', id: show.id, title: show.title }),
    }))} />;
  }
  return (
    <FlatList data={podcasts.shows} keyExtractor={show => show.id}
      refreshControl={<RefreshControl refreshing={false} onRefresh={podcasts.refresh} tintColor={theme.accent} />}
      contentContainerStyle={{ paddingBottom: 24 }}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}, ${count(item.episodes.length)}`}
          onPress={() => nav.push({ name: 'podcast', id: item.id, title: item.title })}
          style={({ pressed }) => [styles.showRow, { opacity: pressed ? 0.65 : 1 }]}>
          <ShowCover show={item} size={56} />
          <View style={styles.grow}>
            <Text numberOfLines={2} style={{ color: theme.ink, fontWeight: '700', fontSize: 16 }}>{item.title}</Text>
            <Text style={{ color: theme.muted, fontSize: 13 }}>{count(item.episodes.length)}</Text>
          </View>
          <Icon name="more" size={14} color={theme.muted} />
        </Pressable>
      )}
      ListEmptyComponent={podcasts.loading ? <RowSkeletons count={5} />
        : podcasts.error ? <ErrorMessage error={podcasts.error} retry={podcasts.refresh} />
        : <Message icon="podcast" title="Nenhum podcast" detail="Os programas aparecem aqui depois que o servidor os indexar." />} />
  );
}

export function PodcastScreen({ route }: { route: Extract<Route, { name: 'podcast' }> }) {
  const theme = usePalette();
  const nav = useNav();
  const actions = useActions();
  const podcasts = usePodcasts();
  const { downloads, track: now, play } = useMediaLibrary();
  const show = podcasts.shows.find(item => item.id === route.id);
  const playEpisode = useCallback((track: MediaTrack) => void play(track, [track]), [play]);

  return (
    <View style={styles.fill}>
      <Header onBack={nav.pop} title={show?.title ?? route.title}
        right={<IconButton name="refresh" label="Atualizar episódios" onPress={podcasts.refresh} disabled={podcasts.loading} />} />
      <FlatList data={show?.episodes ?? []} keyExtractor={episode => episode.track.id} extraData={[downloads, podcasts.pending, podcasts.failed]}
        contentContainerStyle={{ paddingBottom: 24 }}
        ListHeaderComponent={show ? (
          <View style={styles.showHead}>
            <ShowCover show={show} size={96} />
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={{ color: theme.ink, fontWeight: '800', fontSize: 22 }}>{show.title}</Text>
              <Text style={{ color: theme.muted, fontSize: 14 }}>{count(show.episodes.length)}</Text>
            </View>
          </View>
        ) : undefined}
        renderItem={({ item }) => {
          const { track, homelab } = item;
          if (!homelab || homelab.status === 'ready') {
            return <TrackRow track={track} subtitle={[dateOf(homelab?.publishedAt), track.duration ? formatTime(track.duration) : undefined].filter(Boolean).join(' · ')}
              current={now?.id === track.id} download={downloads[track.id]} onPress={playEpisode} onMore={actions.track} />;
          }
          return <HomelabEpisode episode={homelab} pending={podcasts.pending.has(track.id)} failed={podcasts.failed.has(track.id)} onPrepare={podcasts.prepare} />;
        }}
        ListEmptyComponent={podcasts.loading ? <RowSkeletons count={6} /> : <Message icon="podcast" title="Nenhum episódio" detail="Este programa ainda não tem episódios no acervo." />} />
    </View>
  );
}

/** An episode that is not on the homelab yet: tapping asks the homelab to download it. */
function HomelabEpisode({ episode, pending, failed, onPrepare }: {
  episode: PodcastEpisode; pending: boolean; failed: boolean; onPrepare: (episode: PodcastEpisode) => Promise<void>;
}) {
  const theme = usePalette();
  const { track } = episode;
  const serverFailed = episode.status === 'error' || (failed && episode.status === 'available');
  const working = pending || episode.status === 'queued' || episode.status === 'downloading';
  const state = serverFailed ? (failed ? 'Falha ao solicitar. Toque para tentar de novo.' : 'Falha no download do homelab. Toque para tentar de novo.')
    : pending ? 'Solicitando download…' : episode.status === 'queued' ? 'Na fila do homelab'
    : episode.status === 'downloading' ? 'Baixando no homelab…' : 'Toque para baixar no homelab';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${track.title}. ${state}`} disabled={working}
      onPress={() => void onPrepare(episode)} style={({ pressed }) => [styles.episode, { opacity: pressed ? 0.65 : 1 }]}>
      <TrackCover track={track} size={46} />
      <View style={styles.grow}>
        <Text numberOfLines={2} style={{ color: theme.ink, fontWeight: '600', fontSize: 15 }}>{track.title}</Text>
        <Text style={{ color: serverFailed ? theme.danger : theme.muted, fontSize: 13 }}>
          {[dateOf(episode.publishedAt), state].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {working ? <ActivityIndicator color={theme.accent} accessibilityLabel={state} />
        : <Icon name={serverFailed ? 'refresh' : 'cloudDownload'} color={theme.accent} size={22} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  showRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: pagePadding },
  showHead: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: pagePadding, paddingBottom: 12 },
  episode: { minHeight: Math.max(minTarget, 64), flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: pagePadding },
});

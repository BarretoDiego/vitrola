import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Animated, BackHandler, Easing, Keyboard, Linking, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DataProvider, useDiscoteca } from './src/data';
import { readConnectionLink, type ConnectionLink } from './src/data/library';
import { readPairInvite } from './src/data/pairing';
import { MediaProvider, useMediaLibrary } from './src/media';
import { useNav, type Route, type StackRoute, type Tab } from './src/nav';
import { NavProvider } from './src/nav';
import { ActionsProvider } from './src/ui/actions';
import { railWidth, useWide } from './src/ui/components';
import { MiniPlayer, PlayerLayer, PlayerSheetProvider } from './src/ui/player';
import { BrandMark, Icon, usePalette, type IconName } from './src/ui/primitives';
import { SceneryArt, SceneryProvider } from './src/ui/scenery';
import { AlbumListScreen } from './src/ui/screens/albums';
import { ArtistScreen } from './src/ui/screens/artist';
import { AlbumScreen, PlaylistScreen } from './src/ui/screens/collection';
import { HomeScreen } from './src/ui/screens/home';
import { LibraryScreen } from './src/ui/screens/library';
import { PodcastScreen, PodcastsProvider } from './src/ui/screens/podcasts';
import { SearchScreen } from './src/ui/screens/search';
import { Settings } from './src/ui/settings';
import { ThemeProvider } from './src/ui/theme';
import { useReducedMotion, WaveformProvider } from './src/ui/waveform';

const tabs: { id: Tab; title: string; icon: IconName }[] = [
  { id: 'home', title: 'Início', icon: 'home' },
  { id: 'search', title: 'Buscar', icon: 'search' },
  { id: 'library', title: 'Biblioteca', icon: 'library' },
];

export default function App() {
  const colorScheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <StatusBar style={colorScheme === 'light' ? 'dark' : 'light'} />
      <ThemeProvider>
        <SceneryProvider>
          <DataProvider>
            <WaveformProvider><MediaLayer /></WaveformProvider>
          </DataProvider>
        </SceneryProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function MediaLayer() {
  const theme = usePalette();
  const { loadLyrics, scrobble } = useDiscoteca();
  return (
    <MediaProvider loadLyrics={loadLyrics} scrobble={scrobble}>
      <View style={[styles.fill, { backgroundColor: theme.background }]}>
        <NavProvider>
          <PlayerSheetProvider>
            <ActionsProvider>
              <PodcastsProvider>
                <Shell />
              </PodcastsProvider>
            </ActionsProvider>
          </PlayerSheetProvider>
        </NavProvider>
      </View>
    </MediaProvider>
  );
}

function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return visible;
}

function Shell() {
  const theme = usePalette();
  const nav = useNav();
  const wide = useWide();
  const keyboard = useKeyboardVisible();
  const { loadLyrics, profile } = useDiscoteca();
  const { track } = useMediaLibrary();
  const [sharedInvite, setSharedInvite] = useState<string | null>(null);
  const [sharedConnection, setSharedConnection] = useState<ConnectionLink | null>(null);
  const navRef = useRef(nav);
  navRef.current = nav;

  useEffect(() => {
    function openConnection(value: string) {
      if (readPairInvite(value)) {
        setSharedInvite(value);
        navRef.current.go({ name: 'settings' });
        return;
      }
      const connection = readConnectionLink(value);
      if (!connection) return;
      setSharedConnection(connection);
      navRef.current.go({ name: 'settings' });
    }
    const subscription = Linking.addEventListener('url', ({ url }) => openConnection(url));
    let active = true;
    void Linking.getInitialURL().then(url => { if (active && url) openConnection(url); }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const current = navRef.current;
      if (current.playerOpen) { current.closePlayer(); return true; }
      if (current.pop()) return true;
      if (current.tab !== 'home') { current.select('home'); return true; }
      return false;
    });
    return () => subscription.remove();
  }, []);

  function renderRoute(route: StackRoute): ReactNode {
    switch (route.name) {
      case 'album': return <AlbumScreen route={route} />;
      case 'artist': return <ArtistScreen route={route} />;
      case 'playlist': return <PlaylistScreen route={route} />;
      case 'podcast': return <PodcastScreen route={route} />;
      case 'albums': return <AlbumListScreen route={route} />;
      case 'settings': return (
        <Settings key={profile?.id ?? 'setup'} sharedConnection={sharedConnection} onSharedConnectionRead={() => setSharedConnection(null)}
          sharedInvite={sharedInvite} onSharedInviteRead={() => setSharedInvite(null)} />
      );
    }
  }

  const covered = nav.playerOpen;
  return (
    <>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom', 'left', 'right']}
        accessibilityElementsHidden={covered} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>
        <View style={[styles.fill, wide && styles.split]}>
          {wide ? <Rail /> : null}
          <View style={styles.fill}>
            <View style={styles.fill}>
              {tabs.map(({ id }) => nav.visited[id]
                ? <TabStack key={id} tab={id} active={nav.tab === id} render={renderRoute} /> : null)}
            </View>
            {!(keyboard && nav.tab === 'search') ? (
              <View style={[styles.dock, { backgroundColor: theme.background, borderColor: theme.border }]}>
                {track ? <View style={styles.mini}><MiniPlayer /></View> : null}
                {wide ? null : <TabBar />}
              </View>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
      <PlayerLayer loadLyrics={loadLyrics} />
    </>
  );
}

function rootScreen(tab: Tab) {
  return tab === 'home' ? <HomeScreen /> : tab === 'search' ? <SearchScreen /> : <LibraryScreen />;
}

type Entry = { route: StackRoute; leaving: boolean };

/**
 * One navigation stack per tab. Every screen stays mounted under the one on top, so going back
 * keeps scroll position and loaded data; pushes slide in and pops slide out.
 */
function TabStack({ tab, active, render }: { tab: Tab; active: boolean; render: (route: StackRoute) => ReactNode }) {
  const nav = useNav();
  const routes = nav.stacks[tab];
  const [lastRoutes, setLastRoutes] = useState(routes);
  const [entries, setEntries] = useState<Entry[]>(() => routes.map(route => ({ route, leaving: false })));
  if (routes !== lastRoutes) {
    // Derived during render so the screen that is being popped keeps its state while it slides out.
    setLastRoutes(routes);
    const kept = entries.filter(entry => entry.leaving && !routes.some(route => route.key === entry.route.key));
    const removed = entries.filter(entry => !entry.leaving && !routes.some(route => route.key === entry.route.key));
    const exiting = removed[removed.length - 1];
    setEntries([...routes.map(route => ({ route, leaving: false })), ...kept, ...(exiting ? [{ route: exiting.route, leaving: true }] : [])]);
  }
  const topKey = routes[routes.length - 1]?.key;
  const finish = (key: string) => setEntries(current => current.filter(entry => !(entry.leaving && entry.route.key === key)));

  return (
    <View style={[StyleSheet.absoluteFill, !active && styles.inactive]} pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}>
      <Frame covered={routes.length > 0}>{rootScreen(tab)}</Frame>
      {entries.map(({ route, leaving }) => (
        <Frame key={route.key} slide leaving={leaving} covered={!leaving && route.key !== topKey} onGone={() => finish(route.key)}>
          {render(route)}
        </Frame>
      ))}
    </View>
  );
}

/** Opaque screen layer; `slide` frames glide in on push and out on pop. */
function Frame({ children, slide, leaving, covered, onGone }: {
  children: ReactNode; slide?: boolean; leaving?: boolean; covered?: boolean; onGone?: () => void;
}) {
  const theme = usePalette();
  const reduce = useReducedMotion();
  const progress = useRef(new Animated.Value(slide && !leaving ? 0 : 1)).current;
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    if (!slide) return;
    Animated.timing(progress, {
      toValue: leaving ? 0 : 1, duration: reduce ? 0 : leaving ? 170 : 230,
      easing: leaving ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => { if (finished && leaving) gone.current?.(); });
  }, [leaving, progress, reduce, slide]);

  return (
    <Animated.View pointerEvents={covered || leaving ? 'none' : 'auto'} accessibilityElementsHidden={covered || leaving}
      importantForAccessibility={covered || leaving ? 'no-hide-descendants' : 'auto'}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.background },
        slide && { opacity: progress, transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [32, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

function TabBar() {
  const theme = usePalette();
  const nav = useNav();
  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {tabs.map(({ id, title, icon }) => {
        const selected = nav.tab === id;
        return (
          <Pressable key={id} accessibilityRole="tab" accessibilityLabel={title} accessibilityState={{ selected }}
            onPress={() => nav.select(id)} style={({ pressed }) => [styles.tab, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name={icon} size={22} color={selected ? theme.accent : theme.muted} />
            <Text style={{ color: selected ? theme.accent : theme.muted, fontWeight: selected ? '800' : '600', fontSize: 11 }}>{title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Side rail for tablets and landscape; same three destinations plus settings. */
function Rail() {
  const theme = usePalette();
  const nav = useNav();
  const items = [...tabs.map(item => ({ ...item, selected: nav.tab === item.id, press: () => nav.select(item.id) })),
    { id: 'settings', title: 'Ajustes', icon: 'settings' as IconName, selected: false, press: () => nav.push({ name: 'settings' } satisfies Route) }];
  return (
    <View style={[styles.rail, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <SceneryArt rail style={styles.railArtwork} />
      <ScrollView contentContainerStyle={styles.railContent} showsVerticalScrollIndicator={false}>
        <View accessibilityRole="tablist" style={{ gap: 4 }}>
          <View style={styles.brand}>
            <BrandMark />
            <Text style={[styles.wordmark, { color: theme.ink }]}>Discoteca</Text>
          </View>
          {items.map(({ id, title, icon, selected, press }) => (
            <Pressable key={id} accessibilityRole="tab" accessibilityLabel={title} accessibilityState={{ selected }} onPress={press}
              style={({ pressed }) => [styles.railItem, { opacity: pressed ? 0.68 : 1 }, selected && { backgroundColor: theme.accentSoft }]}>
              <Icon name={icon} size={20} color={selected ? theme.accent : theme.muted} />
              <Text style={{ color: selected ? theme.accent : theme.muted, fontWeight: selected ? '800' : '600', fontSize: 14 }}>{title}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  split: { flexDirection: 'row' },
  inactive: { opacity: 0 },
  dock: { borderTopWidth: StyleSheet.hairlineWidth },
  mini: { paddingHorizontal: 8, paddingTop: 8 },
  tabs: { minHeight: 58, flexDirection: 'row' },
  tab: { flex: 1, minWidth: 0, minHeight: 56, justifyContent: 'center', alignItems: 'center', gap: 3 },
  rail: { width: railWidth, flexGrow: 0, borderRightWidth: StyleSheet.hairlineWidth },
  railArtwork: { left: 0, right: 0, bottom: 0, height: 85, opacity: 0.3 },
  railContent: { padding: 10 },
  brand: { gap: 8, padding: 10, flexDirection: 'row', alignItems: 'center' },
  wordmark: { fontSize: 20, fontWeight: '800', letterSpacing: -0.6 },
  railItem: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 13 },
});

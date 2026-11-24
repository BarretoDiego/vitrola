import { memo, useCallback, useEffect, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DataProvider, useDiscoteca } from './src/data';
import { readConnectionLink, type ConnectionLink } from './src/data/library';
import { readPairInvite } from './src/data/pairing';
import { MediaProvider, useMediaLibrary } from './src/media';
import { Browser, type CatalogSection, type Collection } from './src/ui/library';
import { MiniPlayer, Player } from './src/ui/player';
import { BrandMark, Icon, IconButton, type IconName, usePalette } from './src/ui/primitives';
import { Settings } from './src/ui/settings';
import { SceneryArt, SceneryProvider } from './src/ui/scenery';
import { WaveformProvider } from './src/ui/waveform';

type Page = 'home' | 'search' | 'library' | 'downloads' | 'settings';
type LibraryPage = Exclude<Page, 'settings'>;
const LibraryBrowser = memo(Browser);
const destinations: {id: Page; title: string; icon: IconName}[] = [
  {id: 'home', title: 'Início', icon: 'home'},
  {id: 'search', title: 'Busca', icon: 'search'},
  {id: 'library', title: 'Biblioteca', icon: 'library'},
  {id: 'downloads', title: 'Downloads', icon: 'download'},
  {id: 'settings', title: 'Ajustes', icon: 'settings'},
];

export default function App() {
  const colorScheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <StatusBar style={colorScheme === 'light' ? 'dark' : 'light'} />
      <SceneryProvider>
        <DataProvider>
          <WaveformProvider><MediaLayer /></WaveformProvider>
        </DataProvider>
      </SceneryProvider>
    </SafeAreaProvider>
  );
}

function MediaLayer() {
  const { loadLyrics } = useDiscoteca();
  return <MediaProvider loadLyrics={loadLyrics}><Discoteca /></MediaProvider>;
}

function Discoteca() {
  const theme = usePalette();
  const { loadLyrics, profile } = useDiscoteca();
  const {track} = useMediaLibrary();
  const [libraryPage, setLibraryPage] = useState<LibraryPage>('home');
  const [settingsVisible, setSettingsVisible] = useState(false);
  const page = settingsVisible ? 'settings' : libraryPage;
  const [section, setSection] = useState<CatalogSection>('tracks');
  const [collection, setCollection] = useState<Collection | null>(null);
  const [player, setPlayer] = useState(false);
  const [sharedInvite, setSharedInvite] = useState<string | null>(null);
  const [sharedConnection, setSharedConnection] = useState<ConnectionLink | null>(null);
  const {width, height} = useWindowDimensions();
  const sidebar = width >= 780 && width > height;

  const navigate = useCallback((target: Page) => {
    if (target === 'settings') {
      setSettingsVisible(true);
      return;
    }
    setCollection(null);
    setLibraryPage(target);
    setSettingsVisible(false);
  }, []);
  const openSettings = useCallback(() => navigate('settings'), [navigate]);
  const browse = useCallback((target: CatalogSection) => {
    setSection(target);
    setCollection(null);
    setLibraryPage('library');
    setSettingsVisible(false);
  }, []);

  useEffect(() => {
    function openConnection(value: string) {
      if (readPairInvite(value)) {
        setSharedInvite(value);
        setPlayer(false);
        navigate('settings');
        return;
      }
      const connection = readConnectionLink(value);
      if (!connection) return;
      setSharedConnection(connection);
      setPlayer(false);
      navigate('settings');
    }
    const subscription = Linking.addEventListener('url', ({url}) => openConnection(url));
    let active = true;
    void Linking.getInitialURL().then(url => { if (active && url) openConnection(url); }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, [navigate]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (player) { setPlayer(false); return true; }
      if (settingsVisible) { setSettingsVisible(false); return true; }
      if (collection) { setCollection(null); return true; }
      if (page !== 'home') { navigate('home'); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [collection, navigate, page, player, settingsVisible]);

  return (
    <SafeAreaView style={[styles.fill, {backgroundColor: theme.background}]} edges={['top', 'bottom', 'left', 'right']}>
      <View style={[styles.fill, sidebar && styles.split]}>
        <LinearGradient colors={theme.hero} locations={[0, 0.47, 1]} pointerEvents="none" style={StyleSheet.absoluteFill} />
        {sidebar ? <Navigation page={page} navigate={navigate} sidebar /> : null}
        <View style={styles.fill}>
          {!sidebar && page === 'home' && !collection ? (
            <View style={styles.masthead}>
              <BrandMark />
              <Text style={[styles.wordmark, {color: theme.ink}]}>Discoteca</Text>
              <View style={styles.fill} />
              <IconButton name="search" label="Buscar na biblioteca" onPress={() => navigate('search')} active />
            </View>
          ) : null}
          <View style={[styles.fill, settingsVisible && styles.hidden]} accessibilityElementsHidden={settingsVisible}
            importantForAccessibility={settingsVisible ? 'no-hide-descendants' : 'auto'}>
            <LibraryBrowser key={profile?.id ?? 'no-profile'} page={libraryPage} section={section} collection={collection}
              browse={browse} setCollection={setCollection} openSettings={openSettings} visible={!settingsVisible} />
          </View>
          {settingsVisible ? <Settings key={profile?.id ?? 'setup'} sharedConnection={sharedConnection}
                onSharedConnectionRead={() => setSharedConnection(null)} sharedInvite={sharedInvite}
                onSharedInviteRead={() => setSharedInvite(null)} /> : null}
          {track || !sidebar ? (
            <View style={[styles.bottomDock, {backgroundColor: theme.background, borderColor: theme.border}]}>
              {track ? (
                <View style={styles.dock}>
                  <MiniPlayer visible={!player} onOpen={() => setPlayer(true)} />
                </View>
              ) : null}
              {sidebar ? null : <Navigation page={page} navigate={navigate} sidebar={false} />}
            </View>
          ) : null}
        </View>
      </View>
      <Player visible={player} loadLyrics={loadLyrics} onClose={() => setPlayer(false)} />
    </SafeAreaView>
  );
}

function Navigation({page, navigate, sidebar}: {page: Page; navigate: (page: Page) => void; sidebar: boolean}) {
  const theme = usePalette();
  const items = (
    <View accessibilityRole="tablist" style={sidebar ? styles.railItems : styles.tabs}>
      {sidebar ? (
        <View style={styles.brand}>
          <BrandMark />
          <Text style={[styles.wordmark, {color: theme.ink}]}>Discoteca</Text>
        </View>
      ) : null}
      {destinations.map(({id, title, icon}) => {
        const active = id === page;
        return (
          <Pressable key={id} accessibilityRole="tab" accessibilityLabel={title}
            accessibilityState={{selected: active}} onPress={() => navigate(id)}
            style={({pressed}) => [
              sidebar ? styles.railItem : styles.tab,
              {opacity: pressed ? 0.68 : 1},
              sidebar && active && {backgroundColor: theme.accentSoft},
            ]}>
            <View style={sidebar ? undefined : styles.tabGlyph}>
              {active && !sidebar ? <LinearGradient colors={theme.nav} start={{x: 0, y: 1}} end={{x: 1, y: 0}}
                pointerEvents="none" style={[StyleSheet.absoluteFill, {borderRadius: 16}]} /> : null}
              <Icon name={icon} size={20} color={active ? theme.accent : theme.muted} />
            </View>
            <Text style={[
              sidebar ? styles.railLabel : styles.tabLabel,
              {color: active ? theme.accent : theme.muted, fontWeight: active ? '800' : '600'},
            ]} numberOfLines={2}>{title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  return sidebar
    ? <View style={[styles.sidebar, {backgroundColor: theme.surface, borderColor: theme.border}]}>
        <SceneryArt rail style={styles.railArtwork} />
        <ScrollView contentContainerStyle={styles.railContent} showsVerticalScrollIndicator={false}>{items}</ScrollView>
      </View>
    : items;
}

const styles = StyleSheet.create({
  fill: {flex: 1, minWidth: 0},
  hidden: {display: 'none'},
  split: {flexDirection: 'row'},
  masthead: {paddingHorizontal: 17, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8},
  wordmark: {fontSize: 20, fontWeight: '800', letterSpacing: -0.6},
  sidebar: {width: 166, flexGrow: 0, borderRightWidth: StyleSheet.hairlineWidth},
  railArtwork: {left: 0, right: 0, bottom: 0, height: 85, opacity: 0.3},
  railContent: {padding: 10},
  railItems: {gap: 4},
  brand: {gap: 8, padding: 10, flexDirection: 'row', alignItems: 'center'},
  railItem: {minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 9, borderRadius: 13},
  railLabel: {fontSize: 13, flexShrink: 1},
  bottomDock: {borderTopWidth: StyleSheet.hairlineWidth},
  dock: {paddingHorizontal: 12, paddingTop: 7, paddingBottom: 3},
  tabs: {minHeight: 56, flexDirection: 'row', paddingHorizontal: 8, gap: 2},
  tab: {flex: 1, minWidth: 0, justifyContent: 'center', alignItems: 'center', paddingVertical: 5, paddingHorizontal: 2, gap: 3},
  tabLabel: {fontSize: 11, textAlign: 'center', flexShrink: 1},
  tabGlyph: {width: 48, height: 28, alignItems: 'center', justifyContent: 'center'},
});

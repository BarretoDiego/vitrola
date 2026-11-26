import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import type { AlbumListType } from '../../opensubsonic';
import { useDiscoteca } from '../data';
import { defaultTrackSort, type TrackSort } from '../data/track-sorting';
import { patchPersistedState, readPersistedState } from '../media/persistence';

export type AlbumSort = Extract<AlbumListType, 'alphabeticalByName' | 'alphabeticalByArtist' | 'newest'>;

export type Tab = 'home' | 'search' | 'library';
export type LibrarySection = 'favorites' | 'artists' | 'albums' | 'genres' | 'songs' | 'playlists' | 'podcasts' | 'radios' | 'downloads';

export type Route =
  // coverArt/title let the destination paint instantly (cover from the cache) while the details load.
  | { name: 'album'; id: string; title?: string; coverArt?: string; subtitle?: string }
  | { name: 'artist'; id: string; title?: string; coverArt?: string }
  | { name: 'playlist'; id: string; title?: string; coverArt?: string }
  | { name: 'podcast'; id: string; title?: string }
  | { name: 'albums'; type: AlbumListType; title: string }
  | { name: 'genre'; id: string; title: string }
  | { name: 'settings' };

export type StackRoute = Route & { key: string };
type Stacks = Record<Tab, StackRoute[]>;

type State = {
  tab: Tab;
  stacks: Stacks;
  visited: Record<Tab, boolean>;
  section: LibrarySection;
  albumSort: AlbumSort;
  songsSort: TrackSort;
  downloadsSort: TrackSort;
  playlistSort: TrackSort;
};

type Action =
  | { type: 'select'; tab: Tab }
  | { type: 'push'; route: StackRoute }
  | { type: 'pop' }
  | { type: 'section'; section: LibrarySection }
  | { type: 'albumSort'; sort: AlbumSort }
  | { type: 'songsSort'; sort: TrackSort }
  | { type: 'downloadsSort'; sort: TrackSort }
  | { type: 'playlistSort'; sort: TrackSort }
  | {
      type: 'hydrateSorts';
      albumSort?: AlbumSort;
      songsSort?: TrackSort;
      downloadsSort?: TrackSort;
      playlistSort?: TrackSort;
    };

const initial: State = {
  tab: 'home',
  stacks: { home: [], search: [], library: [] },
  visited: { home: true, search: false, library: false },
  section: 'albums',
  albumSort: 'alphabeticalByName',
  songsSort: defaultTrackSort,
  downloadsSort: defaultTrackSort,
  playlistSort: defaultTrackSort,
};

function sameRoute(a: Route, b: Route) {
  if (a.name !== b.name) return false;
  return 'id' in a && 'id' in b ? a.id === b.id : 'type' in a && 'type' in b ? a.type === b.type : true;
}

function sameSort(a: TrackSort, b: TrackSort) {
  return a.field === b.field && a.direction === b.direction;
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'select': {
      // Choosing the tab you are already on goes back to its first screen.
      if (action.tab === state.tab) {
        return state.stacks[action.tab].length ? { ...state, stacks: { ...state.stacks, [action.tab]: [] } } : state;
      }
      return { ...state, tab: action.tab, visited: { ...state.visited, [action.tab]: true } };
    }
    case 'push': {
      const stack = state.stacks[state.tab];
      if (stack.length && sameRoute(stack[stack.length - 1], action.route)) return state;
      return { ...state, stacks: { ...state.stacks, [state.tab]: [...stack, action.route] } };
    }
    case 'pop': {
      const stack = state.stacks[state.tab];
      return stack.length ? { ...state, stacks: { ...state.stacks, [state.tab]: stack.slice(0, -1) } } : state;
    }
    case 'section':
      return state.section === action.section ? state : { ...state, section: action.section };
    case 'albumSort':
      return state.albumSort === action.sort ? state : { ...state, albumSort: action.sort };
    case 'songsSort':
      return sameSort(state.songsSort, action.sort) ? state : { ...state, songsSort: action.sort };
    case 'downloadsSort':
      return sameSort(state.downloadsSort, action.sort) ? state : { ...state, downloadsSort: action.sort };
    case 'playlistSort':
      return sameSort(state.playlistSort, action.sort) ? state : { ...state, playlistSort: action.sort };
    case 'hydrateSorts':
      return {
        ...state,
        albumSort: action.albumSort ?? state.albumSort,
        songsSort: action.songsSort ?? state.songsSort,
        downloadsSort: action.downloadsSort ?? state.downloadsSort,
        playlistSort: action.playlistSort ?? state.playlistSort,
      };
  }
}

type Nav = State & {
  playerOpen: boolean;
  pendingSearchQuery: string | null;
  select: (tab: Tab) => void;
  push: (route: Route) => void;
  /** Opens a screen; if the full-screen player is open it is collapsed first. */
  go: (route: Route) => void;
  /** Goes back one screen. Returns false when already at the first screen of the tab. */
  pop: () => boolean;
  setSection: (section: LibrarySection) => void;
  setAlbumSort: (sort: AlbumSort) => void;
  setSongsSort: (sort: TrackSort) => void;
  setDownloadsSort: (sort: TrackSort) => void;
  setPlaylistSort: (sort: TrackSort) => void;
  /** Library shortcut used by "see all"/connection prompts. */
  openLibrary: (section: LibrarySection) => void;
  openSearch: (query: string) => void;
  consumePendingSearchQuery: () => void;
  openPlayer: () => void;
  closePlayer: () => void;
};

const NavContext = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const { profile } = useDiscoteca();
  const profileKey = profile?.id ?? 'local';
  const [state, dispatch] = useReducer(reduce, initial);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [pendingSearchQuery, setPendingSearchQuery] = useState<string | null>(null);
  const sequence = useRef(0);
  const current = useRef(state);
  current.current = state;
  const profileRef = useRef(profileKey);
  profileRef.current = profileKey;

  useEffect(() => {
    let live = true;
    void readPersistedState(profileKey).then((saved) => {
      if (!live || !saved?.sorts) return;
      dispatch({
        type: 'hydrateSorts',
        albumSort: saved.sorts.albumSort,
        songsSort: saved.sorts.songsSort,
        downloadsSort: saved.sorts.downloadsSort,
        playlistSort: saved.sorts.playlistSort,
      });
    });
    return () => { live = false; };
  }, [profileKey]);

  const push = useCallback((route: Route) => dispatch({ type: 'push', route: { ...route, key: `${route.name}-${++sequence.current}` } }), []);
  const go = useCallback((route: Route) => {
    setPlayerOpen(false);
    push(route);
  }, [push]);
  const pop = useCallback(() => {
    if (!current.current.stacks[current.current.tab].length) return false;
    dispatch({ type: 'pop' });
    return true;
  }, []);
  const select = useCallback((tab: Tab) => dispatch({ type: 'select', tab }), []);
  const setSection = useCallback((section: LibrarySection) => dispatch({ type: 'section', section }), []);
  const setAlbumSort = useCallback((sort: AlbumSort) => {
    dispatch({ type: 'albumSort', sort });
    void patchPersistedState(profileRef.current, { sorts: { albumSort: sort } });
  }, []);
  const setSongsSort = useCallback((sort: TrackSort) => {
    dispatch({ type: 'songsSort', sort });
    void patchPersistedState(profileRef.current, { sorts: { songsSort: sort } });
  }, []);
  const setDownloadsSort = useCallback((sort: TrackSort) => {
    dispatch({ type: 'downloadsSort', sort });
    void patchPersistedState(profileRef.current, { sorts: { downloadsSort: sort } });
  }, []);
  const setPlaylistSort = useCallback((sort: TrackSort) => {
    dispatch({ type: 'playlistSort', sort });
    void patchPersistedState(profileRef.current, { sorts: { playlistSort: sort } });
  }, []);
  const openLibrary = useCallback((section: LibrarySection) => {
    setPlayerOpen(false);
    dispatch({ type: 'section', section });
    dispatch({ type: 'select', tab: 'library' });
  }, []);
  const openSearch = useCallback((query: string) => {
    setPlayerOpen(false);
    setPendingSearchQuery(query);
    dispatch({ type: 'select', tab: 'search' });
  }, []);
  const consumePendingSearchQuery = useCallback(() => setPendingSearchQuery(null), []);
  const openPlayer = useCallback(() => setPlayerOpen(true), []);
  const closePlayer = useCallback(() => setPlayerOpen(false), []);

  const value = useMemo<Nav>(() => ({
    ...state,
    playerOpen,
    pendingSearchQuery,
    select,
    push,
    go,
    pop,
    setSection,
    setAlbumSort,
    setSongsSort,
    setDownloadsSort,
    setPlaylistSort,
    openLibrary,
    openSearch,
    consumePendingSearchQuery,
    openPlayer,
    closePlayer,
  }), [state, playerOpen, pendingSearchQuery, select, push, go, pop, setSection, setAlbumSort, setSongsSort, setDownloadsSort, setPlaylistSort, openLibrary, openSearch, consumePendingSearchQuery, openPlayer, closePlayer]);
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav() {
  const context = useContext(NavContext);
  if (!context) throw new Error('NavProvider ausente.');
  return context;
}

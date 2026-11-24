import { createContext, useCallback, useContext, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import type { AlbumListType } from '../../opensubsonic';

export type AlbumSort = Extract<AlbumListType, 'alphabeticalByName' | 'alphabeticalByArtist' | 'newest'>;

export type Tab = 'home' | 'search' | 'library';
export type LibrarySection = 'artists' | 'albums' | 'songs' | 'playlists' | 'podcasts' | 'radios' | 'downloads';

export type Route =
  // coverArt/title let the destination paint instantly (cover from the cache) while the details load.
  | { name: 'album'; id: string; title?: string; coverArt?: string; subtitle?: string }
  | { name: 'artist'; id: string; title?: string; coverArt?: string }
  | { name: 'playlist'; id: string; title?: string; coverArt?: string }
  | { name: 'podcast'; id: string; title?: string }
  | { name: 'albums'; type: AlbumListType; title: string }
  | { name: 'settings' };

export type StackRoute = Route & { key: string };
type Stacks = Record<Tab, StackRoute[]>;

type State = { tab: Tab; stacks: Stacks; visited: Record<Tab, boolean>; section: LibrarySection; albumSort: AlbumSort };
type Action =
  | { type: 'select'; tab: Tab }
  | { type: 'push'; route: StackRoute }
  | { type: 'pop' }
  | { type: 'section'; section: LibrarySection }
  | { type: 'albumSort'; sort: AlbumSort };

const initial: State = {
  tab: 'home',
  stacks: { home: [], search: [], library: [] },
  visited: { home: true, search: false, library: false },
  section: 'albums',
  albumSort: 'alphabeticalByName',
};

function sameRoute(a: Route, b: Route) {
  if (a.name !== b.name) return false;
  return 'id' in a && 'id' in b ? a.id === b.id : 'type' in a && 'type' in b ? a.type === b.type : true;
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
  }
}

type Nav = State & {
  playerOpen: boolean;
  select: (tab: Tab) => void;
  push: (route: Route) => void;
  /** Opens a screen; if the full-screen player is open it is collapsed first. */
  go: (route: Route) => void;
  /** Goes back one screen. Returns false when already at the first screen of the tab. */
  pop: () => boolean;
  setSection: (section: LibrarySection) => void;
  setAlbumSort: (sort: AlbumSort) => void;
  /** Library shortcut used by "see all"/connection prompts. */
  openLibrary: (section: LibrarySection) => void;
  openPlayer: () => void;
  closePlayer: () => void;
};

const NavContext = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduce, initial);
  const [playerOpen, setPlayerOpen] = useState(false);
  const sequence = useRef(0);
  const current = useRef(state);
  current.current = state;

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
  const setAlbumSort = useCallback((sort: AlbumSort) => dispatch({ type: 'albumSort', sort }), []);
  const openLibrary = useCallback((section: LibrarySection) => {
    setPlayerOpen(false);
    dispatch({ type: 'section', section });
    dispatch({ type: 'select', tab: 'library' });
  }, []);
  const openPlayer = useCallback(() => setPlayerOpen(true), []);
  const closePlayer = useCallback(() => setPlayerOpen(false), []);

  const value = useMemo<Nav>(() => ({
    ...state, playerOpen, select, push, go, pop, setSection, setAlbumSort, openLibrary, openPlayer, closePlayer,
  }), [state, playerOpen, select, push, go, pop, setSection, setAlbumSort, openLibrary, openPlayer, closePlayer]);
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav() {
  const context = useContext(NavContext);
  if (!context) throw new Error('NavProvider ausente.');
  return context;
}

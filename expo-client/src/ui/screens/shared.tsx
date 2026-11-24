import { useCallback, useEffect, useState } from 'react';
import type { Album } from '../../../opensubsonic';
import { useNav } from '../../nav';
import { useActions } from '../actions';

/** Shared handlers so every album card behaves the same: tap opens it, long-press shows the menu. */
export function useAlbumHandlers() {
  const nav = useNav();
  const actions = useActions();
  const open = useCallback((album: Album) => nav.push({
    name: 'album', id: album.id, title: album.name, coverArt: album.coverArt, subtitle: album.artist,
  }), [nav.push]); // eslint-disable-line react-hooks/exhaustive-deps
  return { open, more: actions.album };
}

export function useDebounced<T>(value: T, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [delay, value]);
  return debounced;
}

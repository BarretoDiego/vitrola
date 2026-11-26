export type TrackSortField =
  | 'default'
  | 'title'
  | 'artist'
  | 'album'
  | 'duration'
  | 'starred'
  | 'year'
  | 'playCount'
  | 'added';

export type SortDirection = 'asc' | 'desc';

export type TrackSort = {
  field: TrackSortField;
  direction: SortDirection;
};

export type SortableTrack = {
  id: string;
  mediaId?: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  starred?: string;
  userRating?: number;
  year?: number;
  playCount?: number;
  created?: string;
  discNumber?: number;
  trackNumber?: number;
};

export const ptBrCollator = new Intl.Collator('pt-BR', {
  numeric: true,
  sensitivity: 'base',
});

export const defaultTrackSort: TrackSort = { field: 'default', direction: 'asc' };

export const trackSortLabels: Record<TrackSortField, string> = {
  default: 'Padrão',
  title: 'Título',
  artist: 'Artista',
  album: 'Álbum',
  duration: 'Duração',
  starred: 'Curtidas',
  year: 'Ano',
  playCount: 'Reproduções',
  added: 'Adição',
};

export function defaultDirectionForSort(field: TrackSortField): SortDirection {
  switch (field) {
    case 'default':
    case 'title':
    case 'artist':
    case 'album':
      return 'asc';
    case 'duration':
    case 'starred':
    case 'year':
    case 'playCount':
    case 'added':
      return 'desc';
  }
}

export function toggleTrackSort(current: TrackSort, field: TrackSortField): TrackSort {
  if (field === 'default') return { field: 'default', direction: 'asc' };
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: defaultDirectionForSort(field) };
}

function compareText(a: string | undefined, b: string | undefined, dir: 1 | -1): number {
  const left = a?.trim() ?? '';
  const right = b?.trim() ?? '';
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return ptBrCollator.compare(left, right) * dir;
}

function compareNumber(a: number | undefined, b: number | undefined, dir: 1 | -1, allowZero = true): number {
  const leftValid = typeof a === 'number' && Number.isFinite(a) && (allowZero ? a >= 0 : a > 0);
  const rightValid = typeof b === 'number' && Number.isFinite(b) && (allowZero ? b >= 0 : b > 0);
  if (!leftValid && !rightValid) return 0;
  if (!leftValid) return 1;
  if (!rightValid) return -1;
  return (a! - b!) * dir;
}

function parseTimestamp(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function tieBreak(a: SortableTrack, b: SortableTrack): number {
  const discDiff = (a.discNumber ?? 1) - (b.discNumber ?? 1);
  if (discDiff !== 0) return discDiff;
  const trackDiff = (a.trackNumber ?? 0) - (b.trackNumber ?? 0);
  if (trackDiff !== 0) return trackDiff;
  const titleDiff = ptBrCollator.compare(a.title, b.title);
  if (titleDiff !== 0) return titleDiff;
  return a.id.localeCompare(b.id);
}

export function sortTracks<T extends SortableTrack>(
  tracks: readonly T[],
  sort: TrackSort,
  options?: { isStarred?: (track: T) => boolean },
): T[] {
  if (tracks.length <= 1) return [...tracks];
  if (sort.field === 'default') {
    return sort.direction === 'desc' ? [...tracks].reverse() : [...tracks];
  }

  const dir: 1 | -1 = sort.direction === 'asc' ? 1 : -1;
  const checkStarred = options?.isStarred ?? ((track: T) => Boolean(track.starred));

  return [...tracks].sort((a, b) => {
    let primary = 0;
    switch (sort.field) {
      case 'title':
        primary = compareText(a.title, b.title, dir);
        break;
      case 'artist':
        primary = compareText(a.artist, b.artist, dir);
        if (primary === 0) primary = compareText(a.album, b.album, 1);
        break;
      case 'album':
        primary = compareText(a.album, b.album, dir);
        break;
      case 'duration':
        primary = compareNumber(a.duration, b.duration, dir, false);
        break;
      case 'starred': {
        const left = checkStarred(a);
        const right = checkStarred(b);
        if (left !== right) {
          primary = (left ? 1 : 0) - (right ? 1 : 0);
          primary *= dir;
        } else if (left && right) {
          const leftTime = parseTimestamp(a.starred);
          const rightTime = parseTimestamp(b.starred);
          if (leftTime !== undefined && rightTime !== undefined && leftTime !== rightTime) {
            primary = (leftTime - rightTime) * dir;
          }
        }
        break;
      }
      case 'year':
        primary = compareNumber(a.year, b.year, dir, false);
        break;
      case 'playCount':
        primary = compareNumber(a.playCount, b.playCount, dir, true);
        break;
      case 'added':
        primary = compareNumber(parseTimestamp(a.created), parseTimestamp(b.created), dir, true);
        break;
    }

    if (primary !== 0) return primary;
    if (sort.field === 'album') return tieBreak(a, b);
    const titleDiff = ptBrCollator.compare(a.title, b.title);
    if (titleDiff !== 0) return titleDiff;
    return tieBreak(a, b);
  });
}

export function isValidTrackSort(value: unknown): value is TrackSort {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<TrackSort>;
  return (
    typeof candidate.field === 'string' &&
    candidate.field in trackSortLabels &&
    (candidate.direction === 'asc' || candidate.direction === 'desc')
  );
}

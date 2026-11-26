/**
 * How "Tocando agora" presents the record. `auto` picks the device of the song's era so the
 * library reads like a timeline; every other value is a fixed choice made by the listener.
 */
export type MediaStyle = 'auto' | 'cover' | 'sleeve' | 'vinyl' | 'cassette' | 'cd' | 'usb' | 'ipod';
export type ResolvedMediaStyle = Exclude<MediaStyle, 'auto'>;

export const mediaStyles: readonly MediaStyle[] = ['auto', 'cover', 'sleeve', 'vinyl', 'cassette', 'cd', 'usb', 'ipod'];

export const mediaStyleLabels: Record<MediaStyle, string> = {
  auto: 'Pela época',
  cover: 'Capa',
  sleeve: 'Capa + vinil',
  vinyl: 'Toca-discos',
  cassette: 'Fita K7',
  cd: 'CD',
  usb: 'Pendrive',
  ipod: 'Player MP3',
};

/**
 * Dominant consumer format when the recording came out: LP until the Walkman/cassette boom,
 * cassette through the 80s, CD in the 90s, early MP3 pen drives, portable players, and plain
 * cover art for the streaming era (or when the year is unknown).
 */
export function mediaStyleForYear(year: number | undefined | null): ResolvedMediaStyle {
  if (!year || !Number.isFinite(year) || year < 1000) return 'cover';
  if (year <= 1982) return 'vinyl';
  if (year <= 1991) return 'cassette';
  if (year <= 2002) return 'cd';
  if (year <= 2005) return 'usb';
  if (year <= 2012) return 'ipod';
  return 'cover';
}

export function resolveMediaStyle(style: MediaStyle, year: number | undefined | null): ResolvedMediaStyle {
  return style === 'auto' ? mediaStyleForYear(year) : style;
}

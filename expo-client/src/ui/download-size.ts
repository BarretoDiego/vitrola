import type {MediaTrack} from '../media';

const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1});
const positive = (value: number | undefined): value is number => Number.isFinite(value) && (value ?? 0) > 0;

type Size = {bytes: number; estimated: boolean};

function formatSize({bytes, estimated}: Size, partial = false) {
  const [unit, scale] = bytes >= 1e9 ? ['GB', 1e9] as const : bytes >= 1e6 ? ['MB', 1e6] as const : ['KB', 1e3] as const;
  return `${estimated ? '≈ ' : ''}${number.format(bytes / scale)} ${unit}${partial ? ' (parcial)' : ''}`;
}

function trackSize(track: MediaTrack): Size | undefined {
  if (positive(track.size)) return {bytes: track.size, estimated: track.sizeEstimated === true};
  if (track.kind !== 'radio' && positive(track.duration) && positive(track.bitRate)) {
    return {bytes: track.duration * track.bitRate * 125, estimated: true};
  }
}

export function downloadSize(track: MediaTrack): string | undefined {
  const size = trackSize(track);
  return size && formatSize(size);
}

export function collectionDownloadSize(tracks: readonly MediaTrack[]): string | undefined {
  const files = tracks.filter(track => track.kind !== 'radio' && track.kind !== 'preview');
  const sizes = files.map(trackSize).filter((size): size is Size => !!size);
  if (!sizes.length) return undefined;
  return formatSize({
    bytes: sizes.reduce((sum, size) => sum + size.bytes, 0),
    estimated: sizes.some(size => size.estimated),
  }, sizes.length < files.length);
}

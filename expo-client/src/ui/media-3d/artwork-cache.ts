import * as FileSystem from 'expo-file-system/legacy';

/** Cover art cached as local files for the 3D devices (Filament loads textures from file URIs). */
const artworkDir = `${FileSystem.cacheDirectory ?? ''}media-3d/`;

function hash(input: string): string {
  let value = 2166136261;
  for (let i = 0; i < input.length; i++) {
    value ^= input.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
}

/**
 * Local file for the cover art, downloaded once per cover (auth query parameters are left out of
 * the cache key so a new session token does not download it again). Null when unavailable.
 */
export async function downloadArtwork(uri: string | undefined, headers?: Record<string, string>): Promise<string | null> {
  if (!uri) return null;
  if (!/^https?:/i.test(uri)) return uri;
  try {
    await FileSystem.makeDirectoryAsync(artworkDir, { intermediates: true }).catch(() => {});
    const localUri = `${artworkDir}${hash(uri.replace(/([?&])(t|s|u|p|apiKey)=[^&]*/g, '$1'))}.img`;
    const info = await FileSystem.getInfoAsync(localUri);
    if (!info.exists) {
      const result = await FileSystem.downloadAsync(uri, localUri, { headers });
      if (result.status < 200 || result.status >= 300) {
        await FileSystem.deleteAsync(localUri, { idempotent: true });
        return null;
      }
    }
    return localUri;
  } catch {
    return null;
  }
}

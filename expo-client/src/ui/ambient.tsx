import { useMemo } from 'react';
import { StyleSheet, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMediaLibrary } from '../media';
import { deriveArtworkPalette, hexToRgb, type ArtworkPalette } from './artwork-palette';
import { usePalette } from './primitives';

/** rgba() string from a #hex color, for gradient stops that fade to transparent. */
export function alpha(hex: string, opacity: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${opacity})`;
}

/**
 * Palette of the track currently loaded in the player. The whole app shares it so the
 * library, tab bar and mini player carry the same artwork-derived color as "Tocando agora".
 */
export function useAmbientPalette(): ArtworkPalette {
  const { track } = useMediaLibrary();
  const scheme = useColorScheme() === 'light' ? 'light' : 'dark';
  return useMemo(() => deriveArtworkPalette(track, scheme), [track, scheme]);
}

/**
 * Soft artwork-colored glow at the top of a screen that fades into the app background.
 * Screens sit below the status bar, so the glow starts one inset higher and matches the
 * copy painted behind the status bar by `extendsUnderStatusBar` on the app root.
 */
export function AmbientGlow({ extendsUnderStatusBar = false }: { extendsUnderStatusBar?: boolean }) {
  const insets = useSafeAreaInsets();
  const palette = useAmbientPalette();
  const theme = usePalette();
  const light = useColorScheme() === 'light';
  const [top, middle] = palette.hero;
  return (
    <View pointerEvents="none" style={[styles.glow, { top: extendsUnderStatusBar ? 0 : -insets.top }]}>
      <LinearGradient
        colors={[alpha(top, light ? 0.85 : 0.95), alpha(middle, light ? 0.45 : 0.5), alpha(theme.background, 0)]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        // Diagonal from the top-right corner; it must be fully transparent by the midpoint of the
        // axis, otherwise the bottom-right corner keeps some color and the box edge shows as a seam.
        colors={[alpha(palette.glow, light ? 0.14 : 0.24), alpha(palette.glow, 0)]}
        locations={[0, 0.5]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  glow: { position: 'absolute', left: 0, right: 0, height: 480 },
});

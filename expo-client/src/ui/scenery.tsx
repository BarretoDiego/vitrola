import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import * as SecureStore from 'expo-secure-store';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

const scenes = [
  {id: 'horizonte', title: 'Horizonte Rosa', image: require('../../assets/scenery/horizonte.png'),
    thumbnail: require('../../assets/scenery/thumbnails/horizonte.webp')},
  {id: 'aurora', title: 'Aurora Polar', image: require('../../assets/scenery/aurora.png'),
    thumbnail: require('../../assets/scenery/thumbnails/aurora.webp')},
  {id: 'atlantico', title: 'Atlântico', image: require('../../assets/scenery/atlantico.png'),
    thumbnail: require('../../assets/scenery/thumbnails/atlantico.webp')},
  {id: 'metropole', title: 'Metrópole', image: require('../../assets/scenery/metropole.png'),
    thumbnail: require('../../assets/scenery/thumbnails/metropole.webp')},
  {id: 'jardim', title: 'Jardim Lunar', image: require('../../assets/scenery/jardim.png'),
    thumbnail: require('../../assets/scenery/thumbnails/jardim.webp')},
  {id: 'cobre', title: 'Deserto de Cobre', image: require('../../assets/scenery/cobre.png'),
    thumbnail: require('../../assets/scenery/thumbnails/cobre.webp')},
  {id: 'sintonia', title: 'Sintonia FM', image: require('../../assets/scenery/sintonia.png'),
    thumbnail: require('../../assets/scenery/thumbnails/sintonia.webp')},
  {id: 'orbita', title: 'Órbita', image: require('../../assets/scenery/orbita.png'),
    thumbnail: require('../../assets/scenery/thumbnails/orbita.webp')},
] as const;

type Scene = typeof scenes[number];
const storageKey = 'discoteca.scenery';
const SceneContext = createContext<{scene: Scene; select: (scene: Scene) => void}>({scene: scenes[0], select: () => {}});

export function SceneryProvider({children}: {children: ReactNode}) {
  const [scene, setScene] = useState<Scene>(scenes[0]);
  const changed = useRef(false);
  const write = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(storageKey).then(value => {
      const saved = scenes.find(option => option.id === value);
      if (active && saved && !changed.current) setScene(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return (
    <SceneContext.Provider value={{scene, select: next => {
      changed.current = true;
      setScene(next);
      write.current = write.current.then(() => SecureStore.setItemAsync(storageKey, next.id)).catch(() => {});
    }}}>
      {children}
    </SceneContext.Provider>
  );
}

export function SceneryArt({style, rail = false}: {style?: StyleProp<ViewStyle>; rail?: boolean}) {
  const {scene} = useContext(SceneContext);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.art, style]}>
      <Image source={scene.image} contentFit={rail ? 'cover' : 'contain'} contentPosition={{right: 0, bottom: 0}}
        style={StyleSheet.absoluteFill} />
    </View>
  );
}

export const SceneryPicker = memo(function SceneryPicker({ink, border, accent, surface}: {
  ink: string; border: string; accent: string; surface: string;
}) {
  const {scene, select} = useContext(SceneContext);
  const [showImages, setShowImages] = useState(false);
  useEffect(() => {
    let idle: ReturnType<typeof requestIdleCallback> | undefined;
    const frame = requestAnimationFrame(() => {
      idle = requestIdleCallback(() => setShowImages(true), {timeout: 250});
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, []);
  return (
    <View accessibilityRole="radiogroup" style={styles.grid}>
      {scenes.map(option => {
        const selected = option.id === scene.id;
        return (
          <Pressable key={option.id} accessibilityRole="radio" accessibilityLabel={option.title}
            accessibilityState={{checked: selected}} onPress={() => select(option)}
            style={({pressed}) => [styles.option, {backgroundColor: surface, borderColor: selected ? accent : border, opacity: pressed ? .72 : 1}]}>
            <View style={styles.preview} pointerEvents="none">
              {showImages ? <Image source={option.thumbnail} contentFit="contain" priority="low"
                cachePolicy="memory" style={StyleSheet.absoluteFill} /> : null}
            </View>
            <Text numberOfLines={2} style={[styles.label, {color: ink, fontWeight: selected ? '800' : '600'}]}>{option.title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  art: {position: 'absolute', overflow: 'hidden'},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  option: {flexBasis: '45%', flexGrow: 1, minWidth: 0, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingBottom: 8},
  preview: {height: 38, width: '100%'},
  label: {fontSize: 12, textAlign: 'center'},
});

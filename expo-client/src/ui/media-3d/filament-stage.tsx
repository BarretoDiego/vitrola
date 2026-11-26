import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import {
  DefaultLight,
  EntitySelector,
  FilamentScene,
  FilamentView,
  ModelRenderer,
  useBuffer,
  useFilamentContext,
  useModel,
  type Entity,
  type FilamentAsset,
  type Float3,
  type RenderableManager,
  type RenderCallback,
  type TransformManager,
} from 'react-native-filament';
import { useSharedValue, type ISharedValue } from 'react-native-worklets-core';
import type { ResolvedMediaStyle } from '../../media/media-style';
import { isDoubleTap, type Tap } from '../double-tap';
import { downloadArtwork } from './artwork-cache';
import { boundsCorners, FOCAL_MM, NEAR, ORBIT_LIMIT, orbitDistance } from './turntable-camera';

export type DeviceStyle = Exclude<ResolvedMediaStyle, 'cover' | 'sleeve'>;
export type OrbitPose = -1 | 0 | 1;

/*
 * Photoreal playback devices rendered by Filament (PBR + image-based lighting). Models are built
 * by assets/models/source (Blender scripts, `npm run models`); animated parts are named nodes with
 * identity local transforms, so setting their rotation/scale each frame keeps their placement.
 */
const sources: Record<DeviceStyle, number> = {
  vinyl: require('../../../assets/models/turntable.glb'),
  cd: require('../../../assets/models/discman.glb'),
  cassette: require('../../../assets/models/cassette.glb'),
  ipod: require('../../../assets/models/ipod.glb'),
  usb: require('../../../assets/models/usbstick.glb'),
};

/** Entities that carry the AlbumArt material, per device. */
const artEntities: Record<DeviceStyle, string[]> = {
  vinyl: ['Label'],
  cd: ['DiscArt'],
  cassette: ['TapeLabel', 'JCard'],
  ipod: ['ScreenArt'],
  usb: ['Sticker'],
};

// Angles in radians. Azimuth zero faces the front (+Z).
const poses: Record<DeviceStyle, { elevation: number; azimuth: number }> = {
  vinyl: { elevation: 0.67, azimuth: 0.25 },
  cd: { elevation: 0.7, azimuth: 0.26 },
  cassette: { elevation: 0.15, azimuth: -0.18 },
  ipod: { elevation: 0.18, azimuth: 0.4 },
  usb: { elevation: 0.8, azimuth: 0.16 },
};

function subjectGeometry(style: DeviceStyle, asset: FilamentAsset, renderables: RenderableManager, transforms: TransformManager) {
  const shadow = asset.getFirstEntityByName('ContactShadow');
  const min: Float3 = [Infinity, Infinity, Infinity];
  const max: Float3 = [-Infinity, -Infinity, -Infinity];
  const points: Float3[] = [];
  for (const entity of asset.getRenderableEntities()) {
    if (entity.id === shadow?.id) continue;
    const { center, halfExtent } = renderables.getAxisAlignedBoundingBox(entity);
    const matrix = transforms.getWorldTransform(entity).data;
    for (const [x, y, z] of boundsCorners(center, halfExtent)) {
      const point: Float3 = [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        const value = matrix[axis] * x + matrix[4 + axis] * y + matrix[8 + axis] * z + matrix[12 + axis];
        point[axis] = value;
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
      points.push(point);
    }
  }
  if (!Number.isFinite(min[0])) return null;
  const center: Float3 = [0, 0, 0];
  const halfExtent: Float3 = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    center[axis] = (max[axis] + min[axis]) / 2;
    halfExtent[axis] = (max[axis] - min[axis]) / 2;
  }
  // Per-mesh bounds frame the silhouette more tightly. The vinyl arm sweeps above the plinth,
  // so use the whole assembly's envelope there. The other moving parts stay within their chassis.
  const corners = style === 'vinyl'
    ? boundsCorners([0, 0, 0], halfExtent)
    : points.map(([x, y, z]): Float3 => [x - center[0], y - center[1], z - center[2]]);
  return { center, corners };
}

export type FilamentStageProps = {
  style: DeviceStyle;
  height: number;
  trackId?: string;
  pose: OrbitPose;
  onPoseChange: (pose: OrbitPose) => void;
  artworkUri?: string;
  artworkHeaders?: Record<string, string>;
  playing: boolean;
  reduceMotion: boolean;
  /** Track position 0…1, read on every render of the player (about 3 times a second). */
  progress: number;
  onDoubleTap?: () => void;
  accessibilityLabel: string;
};

export const FilamentStage = memo(function FilamentStage(props: FilamentStageProps) {
  const { height, style, trackId, pose, onPoseChange, onDoubleTap, accessibilityLabel, artworkUri, artworkHeaders, playing, progress, reduceMotion } = props;
  // Playback state reaches the render loop through a shared value, so the 3D scene itself never
  // re-renders with progress updates (Filament components re-apply resources on every render).
  const live = useSharedValue({ playing, progress, reduceMotion, pose });
  useEffect(() => { live.value = { playing, progress, reduceMotion, pose }; }, [live, playing, progress, reduceMotion, pose]);
  const dragYaw = useSharedValue(pose * ORBIT_LIMIT);
  const dragging = useSharedValue(false);
  const lastTap = useRef<Tap | null>(null);
  const dragOrigin = useRef(0);
  const tapStart = useRef<Tap | null>(null);
  const cancelTap = () => { tapStart.current = null; lastTap.current = null; };
  useEffect(() => { tapStart.current = null; lastTap.current = null; }, [trackId]);

  const pan = useMemo(() => PanResponder.create({
    // Horizontal drags turn the device; vertical drags still close the player sheet.
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
    onPanResponderGrant: () => {
      tapStart.current = null;
      lastTap.current = null;
      dragOrigin.current = dragYaw.value;
      dragging.value = true;
    },
    onPanResponderMove: (_, g) => {
      dragYaw.value = Math.max(-ORBIT_LIMIT, Math.min(ORBIT_LIMIT, dragOrigin.current - g.dx / 180));
    },
    onPanResponderRelease: () => { dragging.value = false; },
    onPanResponderTerminate: () => { dragging.value = false; },
  }), [dragYaw, dragging]);

  return (
    <View
      {...pan.panHandlers}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={[
        ...(onDoubleTap ? [{ name: 'activate', label: 'Curtir ou descurtir a faixa' }] : []),
        { name: 'viewLeft', label: 'Mostrar vista esquerda' },
        { name: 'viewRight', label: 'Mostrar vista direita' },
        { name: 'viewCenter', label: 'Centralizar mídia' },
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'activate') onDoubleTap?.();
        if (nativeEvent.actionName === 'viewLeft') onPoseChange(-1);
        if (nativeEvent.actionName === 'viewRight') onPoseChange(1);
        if (nativeEvent.actionName === 'viewCenter') onPoseChange(0);
      }}
      onAccessibilityTap={onDoubleTap}
      onTouchStart={({ nativeEvent: { pageX, pageY, touches } }) => {
        if (touches.length !== 1) { cancelTap(); return; }
        tapStart.current = { x: pageX, y: pageY, time: Date.now() };
      }}
      onTouchMove={({ nativeEvent: { pageX, pageY } }) => {
        const start = tapStart.current;
        if (start && Math.hypot(pageX - start.x, pageY - start.y) > 8) cancelTap();
      }}
      onTouchCancel={cancelTap}
      onTouchEnd={({ nativeEvent: { pageX, pageY } }) => {
        const start = tapStart.current;
        if (!start || !onDoubleTap) return;
        tapStart.current = null;
        const tap = { x: pageX, y: pageY, time: Date.now() };
        if (tap.time - start.time >= 300) { cancelTap(); return; }
        if (isDoubleTap(lastTap.current, tap)) {
          lastTap.current = null;
          onDoubleTap();
        } else lastTap.current = tap;
      }}
      style={{ width: '100%', height }}
    >
      <FilamentScene>
        <DeviceScene style={style} artworkUri={artworkUri} artworkHeaders={artworkHeaders} live={live} dragYaw={dragYaw} dragging={dragging} />
      </FilamentScene>
    </View>
  );
});

type Live = { playing: boolean; progress: number; reduceMotion: boolean; pose: OrbitPose };

const DeviceScene = memo(function DeviceScene({ style, artworkUri, artworkHeaders, live, dragYaw, dragging }: {
  style: DeviceStyle;
  artworkUri?: string;
  artworkHeaders?: Record<string, string>;
  live: ISharedValue<Live>;
  dragYaw: ISharedValue<number>;
  dragging: ISharedValue<boolean>;
}) {
  const { transformManager, renderableManager, camera, view } = useFilamentContext();
  const model = useModel(sources[style]);
  const asset = model.state === 'loaded' ? model.asset : undefined;
  const bounds = useMemo(
    () => asset ? subjectGeometry(style, asset, renderableManager, transformManager) : null,
    [asset, renderableManager, style, transformManager],
  );

  // Animated parts, looked up once per loaded model.
  const parts = useMemo(() => {
    if (!asset) return null;
    const find = (name: string): Entity | null => asset.getFirstEntityByName(name) ?? null;
    return {
      record: find('Record'), tonearm: find('Tonearm'), disc: find('Disc'),
      reelLeft: find('ReelLeft'), reelRight: find('ReelRight'), progress: find('Progress'),
      led: find('LedGlow'), display: find('DisplayGlow'),
    };
  }, [asset]);

  // Worklet closures are copied, so per-frame animation state lives in a shared value.
  const anim = useSharedValue({ spin: 0, omega: 0, arm: 0, reelL: 0, reelR: 0, shown: 0, blink: 0, ledOn: false, aspect: 0, distance: 0 });

  const renderCallback: RenderCallback = useMemo(() => {
    const { elevation, azimuth } = poses[style];
    return (info) => {
      'worklet';
      if (!bounds) return;
      const { center, corners } = bounds;
      const state = { ...anim.value };
      const aspect = view.getAspectRatio();
      if (!Number.isFinite(aspect) || aspect <= 0) return;
      if (aspect !== state.aspect) {
        camera.setLensProjection(FOCAL_MM, aspect, NEAR, 20);
        state.aspect = aspect;
        state.distance = orbitDistance(corners, elevation, azimuth, aspect);
      }
      const dt = Math.min(0.05, info.timeSinceLastFrame);
      const { playing: isPlaying, progress: p, reduceMotion: still, pose } = live.value;
      // A drag returns to the selected display pose. Motion reduction switches pose directly.
      let yaw = dragYaw.value;
      const restYaw = pose * ORBIT_LIMIT;
      if (!dragging.value && yaw !== restYaw) {
        const offset = yaw - restYaw;
        yaw = still || Math.abs(offset) < 0.001 ? restYaw : restYaw + offset * Math.exp(-dt * 9);
        dragYaw.value = yaw;
      }
      const az = azimuth + yaw;
      const { distance } = state;
      const eye: Float3 = [
        center[0] + distance * Math.cos(elevation) * Math.sin(az),
        center[1] + distance * Math.sin(elevation),
        center[2] + distance * Math.cos(elevation) * Math.cos(az),
      ];
      camera.lookAt(eye, center, [0, 1, 0]);
      if (parts == null) { anim.value = state; return; }

      // Motor inertia: spins up in about a second and coasts down when paused.
      const target = isPlaying ? (style === 'cd' ? 7.5 : 3.49) : 0;
      state.omega = still ? 0 : state.omega + (target - state.omega) * Math.min(1, dt * (isPlaying ? 2.2 : 1.1));
      state.spin -= state.omega * dt;

      if (style === 'vinyl') {
        if (parts.record) transformManager.setEntityRotation(parts.record, state.spin, [0, 1, 0], false);
        if (parts.tonearm) {
          // Solve the arm angle that puts the stylus on the groove for the current position.
          const radius = 0.146 - Math.min(1, Math.max(0, p)) * 0.084;
          let lo = -0.9;
          let hi = 0;
          for (let i = 0; i < 22; i++) {
            const mid = (lo + hi) / 2;
            const hx = 0.155 + 0.004 * Math.cos(mid) + 0.236 * Math.sin(mid) + 0.045;
            const hy = 0.11 + 0.004 * Math.sin(mid) - 0.236 * Math.cos(mid) - 0.012;
            if (Math.sqrt(hx * hx + hy * hy) > radius) hi = mid; else lo = mid;
          }
          // Paused: the cue lever lifts the stylus where it is; it only travels while playing.
          const wanted = isPlaying ? (lo + hi) / 2 : state.arm;
          state.arm = still ? wanted : state.arm + (wanted - state.arm) * Math.min(1, dt * 1.5);
          transformManager.setEntityRotation(parts.tonearm, state.arm, [0, 1, 0], false);
        }
      } else if (style === 'cd') {
        if (parts.disc) transformManager.setEntityRotation(parts.disc, state.spin, [0, 1, 0], false);
        if (parts.display) transformManager.setEntityScale(parts.display, isPlaying ? [1, 1, 1] : [0.0001, 0.0001, 0.0001], false);
      } else if (style === 'cassette') {
        // Tape runs at constant speed, so the emptier reel turns faster.
        const q = Math.min(1, Math.max(0, p));
        const left = Math.sqrt(0.2 * 0.2 + (1 - q) * (0.45 * 0.45 - 0.2 * 0.2));
        const right = Math.sqrt(0.2 * 0.2 + q * (0.45 * 0.45 - 0.2 * 0.2));
        const speed = isPlaying && !still ? 0.9 : 0;
        state.reelL += (speed / left) * dt;
        state.reelR += (speed / right) * dt;
        if (parts.reelLeft) transformManager.setEntityRotation(parts.reelLeft, state.reelL, [0, 0, 1], false);
        if (parts.reelRight) transformManager.setEntityRotation(parts.reelRight, state.reelR, [0, 0, 1], false);
      } else if (style === 'ipod') {
        state.shown = still ? p : state.shown + (p - state.shown) * Math.min(1, dt * 6);
        if (parts.progress) transformManager.setEntityScale(parts.progress, [Math.max(0.001, Math.min(1, state.shown)), 1, 1], false);
      } else if (style === 'usb') {
        state.blink -= dt;
        if (isPlaying && !still && state.blink <= 0) {
          state.ledOn = Math.random() > 0.35;
          state.blink = 0.04 + Math.random() * 0.12;
        }
        const on = !isPlaying || still || state.ledOn;
        if (parts.led) transformManager.setEntityScale(parts.led, on ? [1, 1, 1] : [0.0001, 0.0001, 0.0001], false);
      }
      anim.value = state;
    };
  }, [anim, bounds, camera, dragYaw, dragging, live, parts, style, transformManager, view]);

  return (
    <FilamentView style={StyleSheet.absoluteFill} enableTransparentRendering renderCallback={renderCallback}>
      <Lighting />
      <ModelRenderer model={model} castShadow receiveShadow>
        <Artwork style={style} uri={artworkUri} headers={artworkHeaders} />
      </ModelRenderer>
    </FilamentView>
  );
});

/**
 * Image-based light + key light. Memoized: Filament's EnvironmentalLight re-applies (and re-releases)
 * its buffer on every render, so it must never re-render with the scene's playback updates.
 */
const Lighting = memo(function Lighting() {
  return <DefaultLight />;
});

/** Applies the album cover to every AlbumArt surface of the device (once per cover). */
const Artwork = memo(function Artwork({ style, uri, headers }: { style: DeviceStyle; uri?: string; headers?: Record<string, string> }) {
  const [file, setFile] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFile(null);
    void downloadArtwork(uri, headers).then((local) => { if (live) setFile(local); });
    return () => { live = false; };
  }, [uri, headers]);
  if (!file) return null;
  return <ArtworkTexture key={file} file={file} names={artEntities[style]} />;
});

function ArtworkTexture({ file, names }: { file: string; names: string[] }) {
  const buffer = useBuffer({ source: { uri: file } });
  if (buffer == null) return null;
  return (
    <>
      {names.map((name) => (
        <EntitySelector key={name} byName={name} textureMap={{ materialName: 'AlbumArt', textureSource: buffer }} />
      ))}
    </>
  );
}

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { DeviceMotion } from 'expo-sensors';
import { Animated, AppState, Easing, PanResponder, Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { isDoubleTap, type Tap } from './double-tap';
import { hapticLight, hapticSuccess } from './haptics';
import { Artwork, Icon, type IconName } from './primitives';
import { useReducedMotion } from './waveform';

export type Cover3DProps = {
  size: number;
  uri?: string;
  headers?: Record<string, string>;
  seed?: string;
  trackId?: string;
  icon?: IconName;
  playing: boolean;
  active: boolean;
  vinylMode: boolean;
  accentColor: string;
  canSwipe?: boolean;
  onSwipeNext?: () => void;
  onSwipePrevious?: () => void;
  onDoubleTapLike?: () => void;
};

const MAX_TILT_DEG = 7;
// 33 1/3 RPM = 1.8 seconds per full rotation
const VINYL_ROTATION_MS = 1800;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export const Cover3D = memo(function Cover3D({
  size,
  uri,
  headers,
  seed,
  trackId,
  icon = 'music',
  playing,
  active,
  vinylMode,
  accentColor,
  canSwipe = true,
  onSwipeNext,
  onSwipePrevious,
  onDoubleTapLike,
}: Cover3DProps) {
  const reduceMotion = useReducedMotion();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const tiltX = useRef(new Animated.Value(0)).current;
  const tiltY = useRef(new Animated.Value(0)).current;
  const playScale = useRef(new Animated.Value(playing ? 1 : 0.93)).current;
  const swipeX = useRef(new Animated.Value(0)).current;
  const vinylSlide = useRef(new Animated.Value(vinylMode && playing ? 1 : 0)).current;
  const vinylSpin = useRef(new Animated.Value(0)).current;
  const heartBurst = useRef(new Animated.Value(0)).current;

  const lastTapRef = useRef<Tap | null>(null);
  const callbacksRef = useRef({ onSwipeNext, onSwipePrevious, canSwipe, reduceMotion });
  callbacksRef.current = { onSwipeNext, onSwipePrevious, canSwipe, reduceMotion };
  useEffect(() => { lastTapRef.current = null; }, [trackId, vinylMode]);
  useEffect(() => { if (reduceMotion) swipeX.setValue(0); }, [reduceMotion, swipeX]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  // Scale smoothly on play/pause (0.93 when paused)
  useEffect(() => {
    if (reduceMotion) {
      playScale.setValue(playing ? 1 : 0.93);
      return;
    }
    Animated.spring(playScale, {
      toValue: playing ? 1 : 0.93,
      friction: 8,
      tension: 90,
      useNativeDriver: true,
    }).start();
  }, [playScale, playing, reduceMotion]);

  // Slide vinyl out when playing in vinyl mode, retract when paused
  useEffect(() => {
    const target = vinylMode && playing ? 1 : 0;
    if (reduceMotion) {
      vinylSlide.setValue(target);
      return;
    }
    Animated.spring(vinylSlide, {
      toValue: target,
      friction: 9,
      tension: 70,
      useNativeDriver: true,
    }).start();
  }, [playing, reduceMotion, vinylMode, vinylSlide]);

  // 33 1/3 RPM continuous vinyl spin — completely stopped when paused, backgrounded, closed, or reduceMotion
  useEffect(() => {
    const shouldSpin = vinylMode && playing && active && appActive && !reduceMotion;
    if (!shouldSpin) {
      vinylSpin.stopAnimation();
      return;
    }
    vinylSpin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(vinylSpin, {
        toValue: 1,
        duration: VINYL_ROTATION_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [active, appActive, playing, reduceMotion, vinylMode, vinylSpin]);

  // DeviceMotion gyro tilt (±7°) — completely stopped when backgrounded, player closed, or reduceMotion
  useEffect(() => {
    const enabled = active && appActive && !reduceMotion;
    if (!enabled) {
      tiltX.setValue(0);
      tiltY.setValue(0);
      return;
    }

    let mounted = true;
    let subscription: { remove(): void } | null = null;
    let lastUpdate = 0;

    void DeviceMotion.isAvailableAsync()
      .then((available) => {
        if (!mounted || !available) return;
        DeviceMotion.setUpdateInterval(65);
        subscription = DeviceMotion.addListener((measurement) => {
          const now = Date.now();
          if (now - lastUpdate < 60) return;
          lastUpdate = now;
          const rot = measurement.rotation;
          if (!rot) return;
          // gamma: left/right roll, beta: front/back pitch around natural ~0.75 rad holding angle
          const normY = clamp(rot.gamma / 0.65, -1, 1);
          const normX = clamp((rot.beta - 0.75) / 0.65, -1, 1);
          Animated.spring(tiltY, {
            toValue: normY,
            friction: 9,
            tension: 48,
            useNativeDriver: true,
          }).start();
          Animated.spring(tiltX, {
            toValue: normX,
            friction: 9,
            tension: 48,
            useNativeDriver: true,
          }).start();
        });
      })
      .catch(() => {
        // Ignore unavailable motion sensors
      });

    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, [active, appActive, reduceMotion, tiltX, tiltY]);

  const triggerHeartBurst = () => {
    if (reduceMotion) return;
    heartBurst.setValue(0);
    Animated.sequence([
      Animated.timing(heartBurst, { toValue: 1, duration: 220, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
      Animated.timing(heartBurst, { toValue: 2, duration: 360, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
    ]).start(() => heartBurst.setValue(0));
  };

  const likeCover = () => {
    if (!onDoubleTapLike) return;
    hapticSuccess();
    triggerHeartBurst();
    onDoubleTapLike();
  };

  const handleTap = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    if (!onDoubleTapLike) return;
    const tap = { x: pageX, y: pageY, time: Date.now() };
    if (isDoubleTap(lastTapRef.current, tap)) {
      lastTapRef.current = null;
      likeCover();
    } else {
      lastTapRef.current = tap;
    }
  };

  const panResponder = useMemo(() => {
    const resetSwipe = () => {
      if (callbacksRef.current.reduceMotion) {
        swipeX.setValue(0);
        return;
      }
      Animated.spring(swipeX, { toValue: 0, friction: 7, tension: 95, useNativeDriver: true }).start();
    };
    return PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          Boolean(callbacksRef.current.canSwipe) &&
          Math.abs(g.dx) > 16 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderGrant: () => { lastTapRef.current = null; },
        onPanResponderMove: (_, g) => {
          if (!callbacksRef.current.reduceMotion) swipeX.setValue(clamp(g.dx * 0.55, -72, 72));
        },
        onPanResponderRelease: (_, g) => {
          const threshold = 54;
          if (g.dx < -threshold || g.vx < -0.55) {
            hapticLight();
            callbacksRef.current.onSwipeNext?.();
          } else if (g.dx > threshold || g.vx > 0.55) {
            hapticLight();
            callbacksRef.current.onSwipePrevious?.();
          }
          resetSwipe();
        },
        onPanResponderTerminate: resetSwipe,
      });
  }, [swipeX]);

  const rotateX = tiltX.interpolate({
    inputRange: [-1, 1],
    outputRange: [`${MAX_TILT_DEG}deg`, `-${MAX_TILT_DEG}deg`],
  });
  const rotateY = tiltY.interpolate({
    inputRange: [-1, 1],
    outputRange: [`-${MAX_TILT_DEG}deg`, `${MAX_TILT_DEG}deg`],
  });
  const sheenTranslateX = tiltY.interpolate({
    inputRange: [-1, 1],
    outputRange: [-size * 0.22, size * 0.22],
  });
  const sheenTranslateY = tiltX.interpolate({
    inputRange: [-1, 1],
    outputRange: [-size * 0.16, size * 0.16],
  });
  const sheenOpacity = tiltY.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: [0.34, 0.14, 0.34],
  });

  const vinylSize = Math.round(size * 0.9);
  const vinylLabelSize = Math.round(vinylSize * 0.36);
  const vinylShift = vinylSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.round(size * 0.18)],
  });
  const sleeveShift = vinylSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -Math.round(size * 0.14)],
  });
  const vinylRotate = vinylSpin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const burstScale = heartBurst.interpolate({
    inputRange: [0, 0.7, 1, 2],
    outputRange: [0.35, 1.18, 1, 1.35],
  });
  const burstOpacity = heartBurst.interpolate({
    inputRange: [0, 0.25, 1, 2],
    outputRange: [0, 0.96, 0.92, 0],
  });

  const radius = Math.min(size * 0.19, 22);

  return (
    <View
      {...panResponder.panHandlers}
      style={[
        styles.stage,
        {
          // Sleeve shifts left 0.14 and the disc (0.9) peeks right 0.18: the pair spans ~1.27 × size.
          width: vinylMode ? Math.round(size * 1.27) : size,
          height: size,
        },
      ]}
    >
      {vinylMode ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.vinylHost,
            {
              width: vinylSize,
              height: vinylSize,
              borderRadius: vinylSize / 2,
              transform: [
                { translateX: vinylShift },
                { scale: playScale },
                { rotate: vinylRotate },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.vinylDisc,
              {
                width: vinylSize,
                height: vinylSize,
                borderRadius: vinylSize / 2,
              },
            ]}
          >
            {/* Concentric vinyl grooves */}
            {[0.88, 0.76, 0.64, 0.52].map((ratio) => {
              const d = Math.round(vinylSize * ratio);
              return (
                <View
                  key={ratio}
                  style={[
                    styles.groove,
                    {
                      width: d,
                      height: d,
                      borderRadius: d / 2,
                    },
                  ]}
                />
              );
            })}
            {/* Subtle diagonal sheen on vinyl */}
            <LinearGradient
              colors={['transparent', 'rgba(255,255,255,0.11)', 'transparent']}
              start={{ x: 0.1, y: 0.1 }}
              end={{ x: 0.9, y: 0.9 }}
              style={[StyleSheet.absoluteFill, { borderRadius: vinylSize / 2 }]}
            />
            {/* Center label with cover art */}
            <View
              style={[
                styles.vinylLabel,
                {
                  width: vinylLabelSize,
                  height: vinylLabelSize,
                  borderRadius: vinylLabelSize / 2,
                  borderColor: accentColor,
                },
              ]}
            >
              <Artwork
                size={vinylLabelSize}
                uri={uri}
                headers={headers}
                seed={seed}
                icon={icon}
                round
              />
              <View style={styles.spindle} />
            </View>
          </View>
        </Animated.View>
      ) : null}

      <Animated.View
        style={[
          styles.coverWrap,
          {
            width: size,
            height: size,
            borderRadius: radius,
            transform: [
              { perspective: 900 },
              { translateX: swipeX },
              ...(vinylMode ? [{ translateX: sleeveShift }] : []),
              { rotateX },
              { rotateY },
              { scale: playScale },
            ],
          },
        ]}
      >
        <Pressable
          accessibilityRole="image"
          accessibilityLabel="Capa do álbum"
          accessibilityActions={onDoubleTapLike ? [{ name: 'activate', label: 'Curtir ou descurtir a faixa' }] : undefined}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === 'activate') likeCover();
          }}
          onAccessibilityTap={onDoubleTapLike ? likeCover : undefined}
          onPress={handleTap}
          onTouchCancel={() => { lastTapRef.current = null; }}
          style={{ width: size, height: size, borderRadius: radius, overflow: 'hidden' }}
        >
          <Artwork
            size={size}
            uri={uri}
            headers={headers}
            seed={seed}
            icon={icon}
          />
          {/* Specular diagonal reflection */}
          {!reduceMotion ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.sheen,
                {
                  opacity: sheenOpacity,
                  transform: [
                    { translateX: sheenTranslateX },
                    { translateY: sheenTranslateY },
                    { rotate: '-24deg' },
                  ],
                },
              ]}
            >
              <LinearGradient
                colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.28)', 'rgba(255,255,255,0)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          ) : null}

          {/* Double-tap heart burst feedback */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.heartOverlay,
              {
                opacity: burstOpacity,
                transform: [{ scale: burstScale }],
              },
            ]}
          >
            <View style={styles.heartBadge}>
              <Icon name="heartFill" size={44} color="#FF9D93" />
            </View>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  vinylHost: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 10px 26px rgba(0,0,0,0.42)',
  },
  vinylDisc: {
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  groove: {
    position: 'absolute',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  vinylLabel: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  spindle: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  coverWrap: {
    borderCurve: 'continuous',
    boxShadow: '0 18px 38px rgba(0,0,0,0.42)',
  },
  sheen: {
    position: 'absolute',
    top: '-30%',
    bottom: '-30%',
    left: '-15%',
    width: '55%',
  },
  heartOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heartBadge: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(18, 16, 28, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

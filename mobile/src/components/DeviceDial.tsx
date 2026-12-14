import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Agent } from '../types';
import { haptic, playSound, startAlienScroll, stopAlienScroll } from '../services/sound';
import { useTheme } from '../theme';
import { Avatar } from './ui';
/**
 * The watch is cut from the shared material spec, the same stock the top bar
 * and the navigation band are made from.
 */
import { ARMOUR, FACE, METAL, NAVY, SHELL } from './watchMaterial';

export interface AgentCounts {
  sessions: number;
  files: number;
}

interface Props {
  agents: Agent[];
  counts: Record<string, AgentCounts>;
  previews: Record<string, string>;
  query: string;
  onSelect: (agent: Agent) => void;
  onOpen: (agent: Agent) => void;
}

const NATIVE = Platform.OS !== 'web';

/**
 * A green indicator bead set into the case, like the lamps that flank the
 * dial on the reference watch.
 */
function Led({ size }: { size: number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: '#090b0c',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: size * 0.66,
          height: size * 0.66,
          borderRadius: size,
          backgroundColor: '#5fbf2a',
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            position: 'absolute',
            left: size * 0.07,
            top: size * 0.05,
            width: size * 0.34,
            height: size * 0.34,
            borderRadius: size,
            backgroundColor: '#b9ef7c',
            opacity: 0.8,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: size * 0.15,
            top: size * 0.1,
            width: size * 0.16,
            height: size * 0.16,
            borderRadius: size,
            backgroundColor: '#f4ffe8',
            opacity: 0.9,
          }}
        />
      </View>
    </View>
  );
}

/**
 * A slice of a ring — used for the highlights that catch the light on the
 * bezel and the dial rim. Quadrants run clockwise from the top left:
 * 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left.
 */
function RingArc({
  left,
  top,
  size,
  width,
  color,
  quadrants,
  opacity = 1,
}: {
  left: number;
  top: number;
  size: number;
  width: number;
  color: string;
  quadrants: number[];
  opacity?: number;
}) {
  const h = size / 2;
  const slot: Record<number, [number, number]> = {
    0: [0, 0],
    1: [1, 0],
    2: [1, 1],
    3: [0, 1],
  };
  return (
    <View style={{ position: 'absolute', left, top, width: size, height: size }}>
      {quadrants.map((q) => {
        const [qx, qy] = slot[q];
        return (
          <View
            key={`arc-${q}`}
            style={{
              position: 'absolute',
              left: qx * h,
              top: qy * h,
              width: h,
              height: h,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                position: 'absolute',
                left: -qx * h,
                top: -qy * h,
                width: size,
                height: size,
                borderRadius: size,
                borderWidth: width,
                borderColor: color,
                opacity,
              }}
            />
          </View>
        );
      })}
    </View>
  );
}

/**
 * The big green button on its grey collar, on the lower right of the case.
 */
function SideButton({ size }: { size: number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: ARMOUR.rib,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: size * 0.92,
          height: size * 0.92,
          borderRadius: size,
          backgroundColor: '#3d4347',
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: size * 0.73,
          height: size * 0.73,
          borderRadius: size,
          backgroundColor: '#78c23a',
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.21,
          top: size * 0.17,
          width: size * 0.28,
          height: size * 0.22,
          borderRadius: size,
          backgroundColor: '#dcf5ad',
          opacity: 0.8,
        }}
      />
    </View>
  );
}

/**
 * Device-mode home, built as the watch itself: a moulded green shell, a
 * machined ring around the dark core and its Omnitrix dial, vented rails
 * either side of a circuit inlay, and the roster docked under the case.
 * Tapping the core opens the selected agent; dragging the face turns it.
 */
export function DeviceDial({ agents, query, onSelect, onOpen }: Props) {
  const { energy } = useTheme();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const ring = useRef(new Animated.Value(0)).current;
  // 0 = watch face, 1 = wheel projected. One clock drives the whole morph:
  // the case sweep, the plate rising out of the core, the fan-out of seats.
  const unfurl = useRef(new Animated.Value(0)).current;
  const drag = useRef({ from: 0, a0: 0, radius: 0 });
  const wheelRef = useRef<any>(null);
  const center = useRef({ x: 0, y: 0 });
  const glow = useRef(new Animated.Value(0)).current;
  const appear = useRef(new Animated.Value(1)).current;
  const step = 360 / (agents.length || 1);

  const q = query.trim().toLowerCase();
  const sel = agents[index] ?? agents[0];

  // Keep the ring parked on the selected slot whenever the roster changes,
  // and pull the selection back inside the roster when it shrinks.
  useEffect(() => {
    const last = Math.max(0, agents.length - 1);
    const next = Math.min(index, last);
    if (next !== index) setIndex(next);
    ring.setValue(-next * step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents.length]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, {
          toValue: 1,
          duration: 2600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: NATIVE,
        }),
        Animated.timing(glow, {
          toValue: 0,
          duration: 2600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: NATIVE,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);

  useEffect(() => {
    appear.setValue(0);
    Animated.timing(appear, { toValue: 1, duration: 240, useNativeDriver: NATIVE }).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);

  // Measure the wheel's centre so drags spin it like a physical disc: the
  // same swipe above or below the core turns it in opposite directions.
  const measureWheel = () => {
    wheelRef.current?.measureInWindow((x: number, y: number, w: number, h: number) => {
      center.current = { x: x + w / 2, y: y + h / 2 };
    });
  };

  // The hand lets go: the wheel snaps to the nearest slot and that alien is
  // seated — one cue for the event (the spin bed has already stopped).
  const seatLanded = useCallback(() => {
    const value = (ring as unknown as { __getValue: () => number }).__getValue();
    const landed = ((-Math.round(value / step) % agents.length) + agents.length) % agents.length;
    Animated.spring(ring, {
      toValue: -landed * step,
      friction: 7,
      tension: 50,
      useNativeDriver: false,
    }).start();
    setIndex(landed);
    if (agents[landed]) onSelect(agents[landed]);
    // The dial locks onto the alien and the Omnitrix goes live.
    playSound('omnitrix-ativado');
    haptic('select');
  }, [agents, onSelect, ring, step]);

  // The wheel is turned by hand and snaps to the nearest agent on release.
  const wheelPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          open && !closing && Math.abs(g.dx) + Math.abs(g.dy) > 8,
        onMoveShouldSetPanResponderCapture: (_, g) =>
          open && !closing && Math.abs(g.dx) + Math.abs(g.dy) > 8,
        onPanResponderGrant: (evt) => {
          drag.current.from = (ring as unknown as { __getValue: () => number }).__getValue();
          const { pageX, pageY } = evt.nativeEvent;
          const dx = pageX - center.current.x;
          const dy = pageY - center.current.y;
          drag.current.a0 = (Math.atan2(dy, dx) * 180) / Math.PI;
          drag.current.radius = Math.hypot(dx, dy);
          // The wheel is turning through aliens — the bed runs with the hand.
          startAlienScroll();
        },
        onPanResponderMove: (_, g) => {
          if (drag.current.radius > 26) {
            const a1 =
              (Math.atan2(g.moveY - center.current.y, g.moveX - center.current.x) * 180) / Math.PI;
            let delta = a1 - drag.current.a0;
            while (delta > 180) delta -= 360;
            while (delta < -180) delta += 360;
            ring.setValue(drag.current.from + delta);
          } else {
            ring.setValue(drag.current.from + g.dx * 0.9);
          }
        },
        onPanResponderRelease: () => {
          stopAlienScroll();
          seatLanded();
        },
        onPanResponderTerminate: () => {
          // A long spin can be cancelled by the system (it looks like a
          // fling); the wheel still snaps to the nearest slot, so it gets the
          // same seat cue as a normal release.
          stopAlienScroll();
          seatLanded();
        },
      }),
    [ring, step, agents, onSelect, open, closing, seatLanded],
  );

  // Tap the core: the face twists, a sheet of light lifts off it and stands up
  // as the dial, and the seats print onto it outward from the chosen slot.
  const openWheel = () => {
    if (!agents.length || closing) return;
    setOpen(true);
    ring.setValue(-index * step);
    unfurl.setValue(0);
    Animated.timing(unfurl, {
      toValue: 1,
      duration: 820,
      // Linear on purpose: every layer (sweep, plate, seats, hub) owns its own
      // slice of the clock, so the projection reads as a sequence rather than
      // one eased blob.
      easing: Easing.linear,
      useNativeDriver: NATIVE,
    }).start();
    setTimeout(measureWheel, 200);
    if (sel) onSelect(sel);
    // The core wakes up and the projection lifts off the face.
    playSound('core-ready');
    haptic('light');
  };

  // Search: typing on the strap lifts the wheel, so the matches are actually
  // visible. The watch has no list under the dial, so without this the query
  // filtered nothing and the search read as broken.
  useEffect(() => {
    if (!q || open || closing) return;
    openWheel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // Close: the dial folds back down into the core along the same path.
  const closeWheel = () => {
    if (closing) return;
    // Back to watch form — a quick transform.
    stopAlienScroll();
    playSound('quick-transform');
    haptic('light');
    setClosing(true);
    Animated.timing(unfurl, {
      toValue: 0,
      duration: 380,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: NATIVE,
    }).start(() => {
      setOpen(false);
      setClosing(false);
    });
  };

  const choose = (i: number) => {
    setIndex(i);
    Animated.spring(ring, {
      toValue: -i * step,
      friction: 7,
      tension: 50,
      useNativeDriver: false,
    }).start();
    if (agents[i]) onSelect(agents[i]);
    // The alien is seated: the Omnitrix goes live.
    playSound('omnitrix-ativado');
    haptic('select');
  };

  const turn = ring.interpolate({ inputRange: [-3600, 3600], outputRange: ['-3600deg', '3600deg'] });
  const counter = ring.interpolate({ inputRange: [-3600, 3600], outputRange: ['3600deg', '-3600deg'] });

  const bodyH = Math.max(300, Math.min(box.h - 10, (box.w - 14) / 0.523));
  const bw = bodyH * 0.523;
  const bh = bodyH;

  const core = bw * 0.86;
  const coreCx = bw / 2;
  const coreCy = bh * 0.28;
  const railW = bw * 0.29;
  const railY = bh * 0.56;
  const railH = bh * 0.35;
  const panelW = bw * 0.27;
  const panelY = bh * 0.705;
  const panelH = bh * 0.21;
  const legY = bh * 0.915;
  const wheelR = bw * 0.315;
  const tile = bw * 0.176;
  const wheelSize = (wheelR + tile) * 2;
  const hub = tile * 1.26;
  // How far the sweep disc must grow to clear the furthest corner of the
  // case on any aspect ratio (web is much taller than the phone).
  const sweepMax = Math.hypot(bw / 2, bh - coreCy) / (core / 2) + 0.18;

  // ── morph choreography ──────────────────────────────────────────────
  // The case is wiped by a disc of light from the core, a projection wave
  // runs out ahead of it, and the plate itself rises edge-on out of the face
  // (rotateX 62° → 0°) so the wheel appears to be built out of the watch.
  const dishFade = unfurl.interpolate({
    inputRange: [0, 0.16],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const dishScale = unfurl.interpolate({
    inputRange: [0.12, 0.82],
    outputRange: [0.12, 1],
    extrapolate: 'clamp',
  });
  const dishTilt = unfurl.interpolate({
    inputRange: [0.2, 0.9],
    outputRange: ['74deg', '0deg'],
    extrapolate: 'clamp',
  });
  const dishLift = unfurl.interpolate({
    inputRange: [0.12, 0.9],
    outputRange: [core * 0.16, 0],
    extrapolate: 'clamp',
  });
  const sweepScale = unfurl.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.16, sweepMax, sweepMax * 1.02],
    extrapolate: 'clamp',
  });
  const sweepFade = unfurl.interpolate({
    inputRange: [0, 0.1, 0.45, 1],
    outputRange: [0, 0.9, 0.9, 0.9],
    extrapolate: 'clamp',
  });
  // Once the sweep has passed, a flat scrim settles over the whole case so
  // no bright corner is left outside the disc. It stays translucent: the
  // watch has to read as the thing the plate is rising out of.
  const scrim = unfurl.interpolate({
    inputRange: [0.18, 0.55],
    outputRange: [0, 0.55],
    extrapolate: 'clamp',
  });
  const waveScale = unfurl.interpolate({
    inputRange: [0, 0.35],
    outputRange: [0.3, 4.2],
    extrapolate: 'clamp',
  });
  const waveFade = unfurl.interpolate({
    inputRange: [0, 0.04, 0.16, 0.45],
    outputRange: [0, 0.65, 0.4, 0],
    extrapolate: 'clamp',
  });
  const flare = unfurl.interpolate({
    inputRange: [0, 0.04, 0.1, 0.28],
    outputRange: [0, 0.85, 0.5, 0],
    extrapolate: 'clamp',
  });
  // The face twists and flares as it powers down, like the reference.
  const faceTwist = unfurl.interpolate({
    inputRange: [0, 0.14, 0.34],
    outputRange: ['0deg', '-16deg', '0deg'],
    extrapolate: 'clamp',
  });
  const facePulse = unfurl.interpolate({
    inputRange: [0, 0.12, 0.34],
    outputRange: [1, 1.07, 1],
    extrapolate: 'clamp',
  });
  const wash = unfurl.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0, 0.3, 0.1],
    extrapolate: 'clamp',
  });
  const hubScale = unfurl.interpolate({
    inputRange: [0.5, 0.9],
    outputRange: [0.35, 1],
    extrapolate: 'clamp',
  });
  const hubFade = unfurl.interpolate({
    inputRange: [0.45, 0.85],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const nameFade = unfurl.interpolate({
    inputRange: [0.62, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  return (
    <View
      style={{ flex: 1, backgroundColor: FACE.bg }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (Math.abs(width - box.w) > 0.5 || Math.abs(height - box.h) > 0.5) setBox({ w: width, h: height });
      }}
    >
      {/* ambient motes, outside the case */}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Animated.View
          key={`mote-${i}`}
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${8 + i * 16}%`,
            top: `${10 + ((i * 37) % 70)}%`,
            width: i % 3 === 0 ? 3 : 2,
            height: i % 3 === 0 ? 3 : 2,
            borderRadius: 3,
            backgroundColor: energy,
            opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.06, 0.2] }),
          }}
        />
      ))}

      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: bw, height: bh }}>
          {/* ── shell silhouette ─────────────────────────────────────── */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.02,
              top: 0,
              width: bw * 0.96,
              height: bh * 0.56,
              borderTopLeftRadius: bw * 0.48,
              borderTopRightRadius: bw * 0.48,
              backgroundColor: SHELL.edge,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              top: bh * 0.52,
              right: 0,
              bottom: 0,
              borderTopLeftRadius: bw * 0.06,
              borderTopRightRadius: bw * 0.06,
              borderBottomLeftRadius: bw * 0.03,
              borderBottomRightRadius: bw * 0.03,
              backgroundColor: SHELL.edge,
            }}
          />
          {/* rim bevel: edge steps up through the shade into the body */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.042,
              top: bh * 0.006,
              width: bw * 0.916,
              height: bh * 0.554,
              borderTopLeftRadius: bw * 0.46,
              borderTopRightRadius: bw * 0.46,
              backgroundColor: SHELL.shade,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.012,
              top: bh * 0.522,
              right: bw * 0.012,
              bottom: bh * 0.012,
              borderTopLeftRadius: bw * 0.05,
              borderTopRightRadius: bw * 0.05,
              borderBottomLeftRadius: bw * 0.025,
              borderBottomRightRadius: bw * 0.025,
              backgroundColor: SHELL.shade,
            }}
          />
          {/* moulded face */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.06,
              top: bh * 0.014,
              width: bw * 0.88,
              height: bh * 0.548,
              borderTopLeftRadius: bw * 0.44,
              borderTopRightRadius: bw * 0.44,
              borderWidth: 1.5,
              borderColor: 'rgba(150,160,168,0.16)',
              backgroundColor: SHELL.body,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.022,
              top: bh * 0.536,
              right: bw * 0.022,
              bottom: bh * 0.022,
              borderTopLeftRadius: bw * 0.045,
              borderTopRightRadius: bw * 0.045,
              borderBottomLeftRadius: bw * 0.02,
              borderBottomRightRadius: bw * 0.02,
              backgroundColor: SHELL.body,
            }}
          />
          {/* raised front plate: the brighter green the core is set into */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.092,
              top: bh * 0.03,
              width: bw * 0.816,
              height: bh * 0.502,
              borderTopLeftRadius: bw * 0.42,
              borderTopRightRadius: bw * 0.42,
              backgroundColor: SHELL.light,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.102,
              top: bh * 0.034,
              width: bw * 0.796,
              height: bh * 0.2,
              borderTopLeftRadius: bw * 0.40,
              borderTopRightRadius: bw * 0.40,
              borderTopWidth: 2,
              borderColor: 'rgba(190,205,215,0.22)',
            }}
          />
          {/* moulded shading: outer walls and the centre channel */}
          {[-1, 1].map((side) => (
            <View
              key={`shade-${side}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: side < 0 ? bw * 0.022 : bw * 0.9,
                top: bh * 0.54,
                width: bw * 0.078,
                bottom: bh * 0.022,
                backgroundColor: SHELL.shade,
                opacity: 0.5,
              }}
            />
          ))}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.345,
              top: bh * 0.54,
              width: bw * 0.31,
              bottom: 0,
              backgroundColor: SHELL.light,
              opacity: 0.75,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.16,
              top: bh * 0.56,
              width: bw * 0.68,
              height: 10,
              borderRadius: 6,
              backgroundColor: SHELL.edge,
              opacity: 0.45,
            }}
          />
          {/* lit crown edge + shoulder seams */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.07,
              top: bh * 0.016,
              width: bw * 0.86,
              height: bh * 0.21,
              borderTopLeftRadius: bw * 0.43,
              borderTopRightRadius: bw * 0.43,
              borderTopWidth: 1.5,
              borderColor: SHELL.hi,
              opacity: 0.5,
            }}
          />
          {/* segmented bezel gaps, each with a machined tab */}
          {[-1, 1].map((side) => (
            <React.Fragment key={`seg-${side}`}>
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (0.5 + side * 0.283) * bw - bw * 0.011,
                  top: 0.195 * bw - (bw * 0.08) / 2,
                  width: bw * 0.022,
                  height: bw * 0.08,
                  backgroundColor: '#0a0c0d',
                  transform: [{ rotate: `${side * 48}deg` }],
                }}
              />
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (0.5 + side * 0.29) * bw - bw * 0.026,
                  top: 0.185 * bw,
                  width: bw * 0.052,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: METAL.hi,
                  opacity: 0.9,
                  transform: [{ rotate: `${side * 48}deg` }],
                }}
              />
            </React.Fragment>
          ))}
          {[-1, 1].map((side) => (
            <View
              key={`seam-${side}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: side < 0 ? bw * 0.03 : bw * 0.9,
                top: bh * 0.27,
                width: bw * 0.07,
                height: 3,
                borderRadius: 2,
                backgroundColor: METAL.mid,
                opacity: 0.9,
                transform: [{ rotate: side < 0 ? '-28deg' : '28deg' }],
              }}
            />
          ))}

          {/* specular sheen along the crown */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.12,
              top: bh * 0.006,
              width: bw * 0.76,
              height: bh * 0.1,
              borderTopLeftRadius: bw * 0.38,
              borderTopRightRadius: bw * 0.38,
              borderTopWidth: 7,
              borderColor: 'rgba(255,255,255,0.10)',
            }}
          />
          {/* soft shadow the core casts on the shell */}
          {/* light pooling around the core */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: bw * 0.05,
              top: coreCy - (bh * 0.5) / 2,
              width: bw * 0.9,
              height: bh * 0.5,
              borderRadius: bw * 0.45,
              backgroundColor: SHELL.light,
              opacity: 0.22,
            }}
          />
          {/* soft shadow the core casts on the shell */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: coreCx - core * 0.58,
              top: coreCy - core * 0.5 + core * 0.16,
              width: core * 1.16,
              height: core * 1.02,
              borderRadius: core,
              backgroundColor: 'rgba(0,0,0,0.55)',
              opacity: 0.28,
            }}
          />

          {/* ── core ─────────────────────────────────────────────────── */}
          <View
            style={{
              position: 'absolute',
              left: coreCx - core / 2 - core * 0.05,
              top: coreCy - core / 2 - core * 0.05,
              width: core * 1.1,
              height: core * 1.1,
              zIndex: 6,
            }}
          >
            {/* moulded rim the core is set into */}
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: -core * 0.035,
                top: -core * 0.035,
                width: core * 1.17,
                height: core * 1.17,
                borderRadius: core,
                backgroundColor: SHELL.edge,
                opacity: 0.75,
              }}
            />
            {/* black bezel */}
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: core * 1.1,
                height: core * 1.1,
                borderRadius: core,
                backgroundColor: '#07090a',
              }}
            />
            <View
              style={{
                position: 'absolute',
                left: core * 0.05,
                top: core * 0.05,
                width: core,
                height: core,
              }}
            >
              {/* the matte black wall the face is sunk into */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: core,
                  height: core,
                  borderRadius: core / 2,
                  backgroundColor: '#0a0c0d',
                }}
              />
              {/* the thin rim the dial sits in — it lives in shadow */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: core * 0.08,
                  top: core * 0.08,
                  width: core * 0.84,
                  height: core * 0.84,
                  borderRadius: core,
                  backgroundColor: '#31373b',
                }}
              />
              {/* light catches the rim along the upper left and lower left */}
              <RingArc
                left={core * 0.08}
                top={core * 0.08}
                size={core * 0.84}
                width={core * 0.016}
                color="#c6ced3"
                quadrants={[0, 3]}
              />
              {/* the far side of the rim falls away into the bezel */}
              <RingArc
                left={core * 0.08}
                top={core * 0.08}
                size={core * 0.84}
                width={core * 0.016}
                color="#1c2022"
                quadrants={[1, 2]}
              />
              {/* outer edge: light above, shadow below */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: -2,
                  top: -2,
                  width: core + 4,
                  height: (core + 4) / 2,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    width: core + 4,
                    height: core + 4,
                    borderRadius: core / 2,
                    borderWidth: 1.5,
                    borderColor: 'rgba(200,210,218,0.32)',
                  }}
                />
              </View>
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: -2,
                  top: core / 2 + 2,
                  width: core + 4,
                  height: core / 2,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    top: -(core / 2 + 2),
                    width: core + 4,
                    height: core + 4,
                    borderRadius: core / 2,
                    borderWidth: 1.5,
                    borderColor: 'rgba(20,24,26,0.65)',
                  }}
                />
              </View>
              {/* the rim drops into a shadow line where it meets the case */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: core * 0.075,
                  top: core * 0.075,
                  width: core * 0.85,
                  height: core * 0.85,
                  borderRadius: core,
                  borderWidth: core * 0.012,
                  borderColor: 'rgba(0,0,0,0.4)',
                }}
              />
              {/* the dial: the Omnitrix X — green top-left and bottom-right
                  quadrants, grey the other two, split by a black cross. It
                  twists and flares before the plate lifts off it. */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: core * 0.1,
                  top: core * 0.1,
                  width: core * 0.8,
                  height: core * 0.8,
                  transform: [{ rotate: faceTwist }, { scale: facePulse }],
                }}
              >
              <Animated.View
                pointerEvents="none"
                style={{
                  width: core * 0.8,
                  height: core * 0.8,
                  borderRadius: core,
                  overflow: 'hidden',
                }}
              >
                {(() => {
                  const g = core * 0.8;
                  const r = g / 2;
                  /**
                   * The face, measured off the reference still.
                   *
                   * The black is a pinwheel cross: the upper vertical arm sits
                   * to the RIGHT of centre and the lower one to the LEFT, so
                   * the green runs from the top of the dial all the way to the
                   * bottom. Every arm is axis aligned - one runs top down, one
                   * runs left to right - and the colour boundaries are cut
                   * from the same numbers, so the black never slices across
                   * the green at an angle.
                   */
                  const armT = r * 0.19; // the vertical arms are this thick
                  const armB = r * 0.15; // the horizontal arm is this thick
                  const upL = r * 0.08; // the upper arm's left edge
                  const upR = upL + armT; // its right edge
                  const loL = -r * 0.22; // the lower arm's left edge
                  const loR = loL + r * 0.17; // its right edge
                  const bandT = -r * 0.06; // the horizontal arm's top edge
                  const bandB = bandT + armB; // its bottom edge
                  return (
                    <>
                      {/* green base */}
                      <View style={{ flex: 1, backgroundColor: '#a2e32e' }} />
                      {/* the two unlit sectors, cut on the cross's own edges */}
                      <View
                        style={{
                          position: 'absolute',
                          left: r + upL,
                          top: 0,
                          width: r - upL,
                          height: r + bandT,
                          backgroundColor: '#4a4848',
                        }}
                      />
                      <View
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: r + bandB,
                          width: r + loR,
                          height: r - bandB,
                          backgroundColor: '#4a4848',
                        }}
                      />
                      {/* light gathering in the lit sectors */}
                      <Animated.View
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: r + upL,
                          height: r + bandT,
                          backgroundColor: '#c6f271',
                          opacity: glow.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0.1, 0.24],
                          }),
                        }}
                      />
                      <Animated.View
                        style={{
                          position: 'absolute',
                          left: r + loR,
                          top: r + bandB,
                          width: r - loR,
                          height: r - bandB,
                          backgroundColor: '#c6f271',
                          opacity: glow.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0.07, 0.18],
                          }),
                        }}
                      />
                      {/* the cross: the arms sit exactly on the sector edges */}
                      <View
                        pointerEvents="none"
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: g,
                          height: g,
                        }}
                      >
                        {/* the upper vertical arm, right of centre */}
                        <View
                          style={{
                            position: 'absolute',
                            left: r + upL,
                            top: 0,
                            width: armT,
                            height: r + bandT,
                            backgroundColor: '#0b0b0c',
                          }}
                        />
                        {/* the lower vertical arm, left of centre */}
                        <View
                          style={{
                            position: 'absolute',
                            left: r + loL,
                            top: r + bandB,
                            width: r * 0.17,
                            height: r - bandB,
                            backgroundColor: '#0b0b0c',
                          }}
                        />
                        {/* the horizontal arm, left to right */}
                        <View
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: r + bandT,
                            width: g,
                            height: armB,
                            backgroundColor: '#0b0b0c',
                          }}
                        />
                        {/* the bevel that catches the light under the arm */}
                        <View
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: r + bandB,
                            width: g,
                            height: 2,
                            backgroundColor: '#9aa1a6',
                            opacity: 0.4,
                          }}
                        />
                      </View>
                    </>
                  );
                })()}
              </Animated.View>
              </Animated.View>

              {/* glass sheen across the top of the core */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: core * 0.16,
                  top: core * 0.1,
                  width: core * 0.68,
                  height: core * 0.22,
                  borderTopLeftRadius: core * 0.6,
                  borderTopRightRadius: core * 0.6,
                  backgroundColor: '#ffffff',
                  opacity: 0.02,
                }}
              />
            </View>

            {/* the whole core opens the agent wheel */}
            <Pressable
              onPress={openWheel}
              accessibilityRole="button"
              accessibilityLabel="Choose an agent"
              style={{
                position: 'absolute',
                left: core * 0.05,
                top: core * 0.05,
                width: core,
                height: core,
                borderRadius: core,
              }}
            />
          </View>

          {/* ── green lamps set into the bezel ────────────────────────── */}
          {[-1, 1].map((side) => (
            <View
              key={`led-${side}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                zIndex: 8,
                left: coreCx + side * core * 0.329 - core * 0.0325,
                top: coreCy + core * 0.2965,
              }}
            >
              <Led size={core * 0.065} />
            </View>
          ))}

          {/* ── the big green button on its collar ────────────────────── */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              zIndex: 8,
              left: coreCx + core * 0.302,
              top: coreCy + core * 0.372,
            }}
          >
            <SideButton size={core * 0.2} />
          </View>

          {/* ── vented rails ─────────────────────────────────────────── */}
          {[0, 1].map((side) => {
            const left = side === 0 ? bw * 0.072 : bw * 0.638;
            return (
              <React.Fragment key={`rail-${side}`}>
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: left - bw * 0.016,
                  top: railY - bw * 0.016,
                  width: railW + bw * 0.032,
                  height: railH + bw * 0.032,
                  borderTopLeftRadius: side === 0 ? bw * 0.12 : bw * 0.03,
                  borderTopRightRadius: side === 0 ? bw * 0.03 : bw * 0.12,
                  borderBottomLeftRadius: bw * 0.03,
                  borderBottomRightRadius: bw * 0.03,
                  backgroundColor: '#0a0c0d',
                  opacity: 0.9,
                }}
              />
              <View
                key={`rail-${side}`}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left,
                  top: railY,
                  width: railW,
                  height: railH,
                  borderTopLeftRadius: side === 0 ? bw * 0.1 : bw * 0.02,
                  borderTopRightRadius: side === 0 ? bw * 0.02 : bw * 0.1,
                  borderBottomLeftRadius: bw * 0.02,
                  borderBottomRightRadius: bw * 0.02,
                  backgroundColor: NAVY.well,
                  borderWidth: 1,
                  borderColor: NAVY.line,
                  overflow: 'hidden',
                }}
              >
                {/* armour segments across the plate */}
                {[0.1, 0.32, 0.54, 0.76].map((top) => (
                  <View
                    key={`vent-${top}`}
                    style={{
                      position: 'absolute',
                      left: railW * 0.06,
                      right: railW * 0.06,
                      top: railH * top,
                      height: railH * 0.15,
                      borderRadius: 2,
                      backgroundColor: '#22272b',
                    }}
                  />
                ))}
                {/* light bevel down the outer edge of the armour */}
                <View
                  style={{
                    position: 'absolute',
                    top: railH * 0.05,
                    bottom: railH * 0.05,
                    width: railW * 0.1,
                    left: side === 0 ? railW * 0.02 : railW * 0.88,
                    borderRadius: railW * 0.04,
                    backgroundColor: ARMOUR.bevel,
                    opacity: 0.42,
                  }}
                />
                {/* machined strip on the inner edge */}
                <Animated.View
                  style={{
                    position: 'absolute',
                    top: railH * 0.06,
                    bottom: railH * 0.06,
                    width: railW * 0.3,
                    left: side === 0 ? railW * 0.62 : railW * 0.08,
                    borderRadius: railW * 0.05,
                    backgroundColor: METAL.hi,
                    opacity: 0.42,
                  }}
                />
                {/* a pale highlight line along the strip — armour, not energy */}
                <View
                  style={{
                    position: 'absolute',
                    top: railH * 0.06,
                    bottom: railH * 0.06,
                    width: railW * 0.05,
                    left: side === 0 ? railW * 0.745 : railW * 0.205,
                    borderRadius: railW * 0.05,
                    backgroundColor: '#9aa2a8',
                    opacity: 0.35,
                  }}
                />
                {/* machined caps */}
                {[0.04, 0.9].map((top) => (
                  <View
                    key={`cap-${top}`}
                    style={{
                      position: 'absolute',
                      top: railH * top,
                      left: side === 0 ? railW * 0.58 : railW * 0.04,
                      width: railW * 0.38,
                      height: 3,
                      borderRadius: 2,
                      backgroundColor: METAL.hi,
                      opacity: 0.75,
                    }}
                  />
                ))}
              </View>
              </React.Fragment>
            );
          })}

          {/* ── circuit inlay ────────────────────────────────────────── */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: (bw - panelW) / 2,
              top: panelY,
              width: panelW,
              height: panelH,
              borderRadius: bw * 0.012,
              backgroundColor: '#0e1113',
              borderWidth: 1.5,
              borderColor: NAVY.line,
            }}
          >
            <Animated.View
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: panelH * 0.08,
                alignItems: 'center',
                opacity: Animated.multiply(
                  appear,
                  unfurl.interpolate({
                    inputRange: [0, 0.5],
                    outputRange: [1, 0],
                    extrapolate: 'clamp',
                  }),
                ),
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 8,
                  fontWeight: '700',
                  letterSpacing: 1.1,
                  color: NAVY.glow,
                  textTransform: 'uppercase',
                  opacity: 0.9,
                }}
              >
                {sel?.name ?? ''}
              </Text>
            </Animated.View>
            {[
              { x: 0.3, y: 0.36, r: 3 },
              { x: 0.62, y: 0.48, r: 2.5 },
              { x: 0.34, y: 0.62, r: 3.5 },
              { x: 0.68, y: 0.76, r: 3 },
              { x: 0.28, y: 0.88, r: 2.5 },
            ].map((dot, i) => (
              <React.Fragment key={`node-${i}`}>
                <View
                  style={{
                    position: 'absolute',
                    left: panelW * dot.x,
                    top: panelH * dot.y,
                    width: dot.r * 2.4,
                    height: dot.r * 2.4,
                    borderRadius: dot.r * 2.4,
                    borderWidth: 1.2,
                    borderColor: '#3f6a83',
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    left: panelW * dot.x + dot.r * 1.2 - 1,
                    top: panelH * dot.y + dot.r * 2.4,
                    width: 1.2,
                    height: panelH * (i % 2 === 0 ? 0.2 : 0.14),
                    backgroundColor: '#2b4c60',
                  }}
                />
              </React.Fragment>
            ))}
          </View>

          {/* ── feet ─────────────────────────────────────────────────── */}
          {[0, 1].map((side) => (
            <View
              key={`foot-${side}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: side === 0 ? bw * 0.08 : bw * 0.66,
                top: legY,
                width: bw * 0.26,
                height: bh - legY - bh * 0.004,
                borderTopLeftRadius: bw * 0.02,
                borderTopRightRadius: bw * 0.02,
                backgroundColor: '#0c0e10',
                borderWidth: 1,
                borderColor: NAVY.line,
              }}
            />
          ))}

          {/* ── the agent wheel, called up from the dial ─────────────── */}
          <Animated.View
            {...wheelPan.panHandlers}
            pointerEvents={open && !closing ? 'box-none' : 'none'}
            style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 20 }}
          >
            {/* tapping the dimmed case folds the dial away */}
            <Pressable
              onPress={closeWheel}
              accessibilityRole="button"
              accessibilityLabel="Close agent dial"
              style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
            />

            {/* the case is not faded over, it is swept by light out of the core */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: coreCx - core / 2,
                top: coreCy - core / 2,
                width: core,
                height: core,
                borderRadius: core / 2,
                backgroundColor: 'rgba(2,10,4,0.94)',
                opacity: sweepFade,
                transform: [{ scale: sweepScale }],
              }}
            />
            {/* flat scrim settles over the corners the disc cannot reach */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
                backgroundColor: '#020a04',
                opacity: scrim,
              }}
            />
            {/* projection wave running ahead of the sweep */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: coreCx - core * 0.3,
                top: coreCy - core * 0.3,
                width: core * 0.6,
                height: core * 0.6,
                borderRadius: core,
                borderWidth: 2,
                borderColor: energy,
                opacity: waveFade,
                transform: [{ scale: waveScale }],
              }}
            />
            {/* the core itself fires, then the plate lifts off it */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: coreCx - core * 0.25,
                top: coreCy - core * 0.25,
                width: core * 0.5,
                height: core * 0.5,
                borderRadius: core,
                backgroundColor: '#baff5e',
                opacity: Animated.multiply(flare, 0.8),
              }}
            />

            <Animated.View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                left: (bw - wheelSize) / 2,
                top: coreCy - wheelSize / 2,
                width: wheelSize,
                height: wheelSize,
                opacity: dishFade,
                transform: [
                  { perspective: 900 },
                  { translateY: dishLift },
                  { rotateX: dishTilt },
                  { scale: dishScale },
                ],
              }}
            >
              {/* machined dish */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: wheelSize,
                  height: wheelSize,
                  borderRadius: wheelSize / 2,
                  backgroundColor: '#041006',
                  borderWidth: 2,
                  borderColor: 'rgba(120,255,140,0.18)',
                }}
              />
              {/* the plate's rim is lit while it hovers */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: -1,
                  top: -1,
                  width: wheelSize + 2,
                  height: wheelSize + 2,
                  borderRadius: wheelSize / 2,
                  borderWidth: 2,
                  borderColor: energy,
                  opacity: wash.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 0.75],
                  }),
                }}
              />
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 11,
                  top: 11,
                  width: wheelSize - 22,
                  height: wheelSize - 22,
                  borderRadius: wheelSize / 2,
                  backgroundColor: '#06150a',
                  borderWidth: 1,
                  borderColor: 'rgba(120,255,140,0.10)',
                }}
              />
              {/* hologram fill: the plate is lit while it is being projected */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 11,
                  top: 11,
                  width: wheelSize - 22,
                  height: wheelSize - 22,
                  borderRadius: wheelSize / 2,
                  backgroundColor: energy,
                  opacity: wash,
                }}
              />
              {/* rim ticks */}
              {Array.from({ length: 24 }).map((_, i) => (
                <View
                  key={`tick-${i}`}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: wheelSize,
                    height: wheelSize,
                    transform: [{ rotate: `${i * 15}deg` }],
                  }}
                >
                  <View
                    style={{
                      position: 'absolute',
                      left: wheelSize / 2 - 1,
                      top: 7,
                      width: 2,
                      height: i % 3 === 0 ? 9 : 4,
                      borderRadius: 1,
                      backgroundColor: i % 3 === 0 ? `${energy}66` : 'rgba(140,255,150,0.18)',
                    }}
                  />
                </View>
              ))}

              {/* the playlist turns here; the body drags it (see wheelPan) */}
              <Animated.View
                ref={wheelRef}
                onLayout={measureWheel}
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: wheelSize,
                  height: wheelSize,
                  transform: [{ rotate: turn }],
                }}
              >
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: wheelSize / 2 - (wheelR + tile * 0.62),
                    top: wheelSize / 2 - (wheelR + tile * 0.62),
                    width: (wheelR + tile * 0.62) * 2,
                    height: (wheelR + tile * 0.62) * 2,
                    borderRadius: wheelSize,
                    borderWidth: 1,
                    borderColor: 'rgba(140,255,150,0.16)',
                  }}
                />
                {/* one spoke between each seat */}
                {agents.map((_, i) => {
                  const outerR = wheelR + tile * 0.6;
                  const innerR = wheelR - tile * 0.72;
                  return (
                    <View
                      key={`spoke-${i}`}
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        width: wheelSize,
                        height: wheelSize,
                        transform: [{ rotate: `${i * step + step / 2}deg` }],
                      }}
                    >
                      <View
                        style={{
                          position: 'absolute',
                          left: wheelSize / 2 - 0.5,
                          top: wheelSize / 2 - outerR,
                          width: 1,
                          height: outerR - innerR,
                          backgroundColor: 'rgba(140,255,150,0.14)',
                        }}
                      />
                    </View>
                  );
                })}
                {agents.map((agent, i) => {
                  const isSel = i === index;
                  const dim =
                    !!q &&
                    !(agent.name.toLowerCase().includes(q) || agent.role.toLowerCase().includes(q));
                  const a = ((i * step) * Math.PI) / 180;
                  const size = isSel ? tile * 1.1 : tile;
                  const x = wheelSize / 2 + wheelR * Math.sin(a) - size / 2;
                  const y = wheelSize / 2 - wheelR * Math.cos(a) - size / 2;
                  // seats print outward from the top slot: nearest first, far
                  // seats last, so the dial unrolls from the chosen agent.
                  const back = (i - index + agents.length) % agents.length;
                  const off = Math.min(back, agents.length - back);
                  const k = off / Math.max(1, Math.floor(agents.length / 2));
                  const from = 0.22 + k * 0.13;
                  const to = Math.min(from + 0.42, 0.98);
                  const grow = unfurl.interpolate({
                    inputRange: [from, to],
                    outputRange: [0, 1],
                    extrapolate: 'clamp',
                  });
                  const dx = grow.interpolate({
                    inputRange: [0, 1],
                    outputRange: [(wheelSize / 2 - (x + size / 2)) * 0.8, 0],
                  });
                  const dy = grow.interpolate({
                    inputRange: [0, 1],
                    outputRange: [(wheelSize / 2 - (y + size / 2)) * 0.8, 0],
                  });
                  const pop = grow.interpolate({
                    inputRange: [0, 0.68, 1],
                    outputRange: [0.22, 1.06, 1],
                  });
                  const spin = grow.interpolate({
                    inputRange: [0, 1],
                    outputRange: [isSel ? '-60deg' : '-105deg', '0deg'],
                  });
                  return (
                    <Pressable
                      key={agent.id}
                      onPress={() => choose(i)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSel }}
                      accessibilityLabel={`Select ${agent.name}${
                        agent.unread ? `, ${agent.unread} unread` : ''
                      }`}
                      style={{
                        position: 'absolute',
                        left: x,
                        top: y,
                        width: size,
                        height: size,
                        opacity: dim ? 0.16 : 1,
                      }}
                    >
                      <Animated.View
                        style={{
                          width: size,
                          height: size,
                          opacity: grow,
                          transform: [{ translateX: dx }, { translateY: dy }, { rotate: spin }, { scale: pop }],
                        }}
                      >
                        {isSel ? (
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: -size * 0.14,
                              top: -size * 0.14,
                              width: size * 1.28,
                              height: size * 1.28,
                              borderRadius: size * 0.5,
                              backgroundColor: energy,
                              opacity: 0.14,
                            }}
                          />
                        ) : null}
                        <Animated.View
                          style={{
                            width: size,
                            height: size,
                            borderRadius: size * 0.28,
                            borderWidth: isSel ? 2 : 1,
                            borderColor: isSel ? energy : 'rgba(140,255,150,0.20)',
                            backgroundColor: '#06170a',
                            overflow: 'hidden',
                            transform: [{ rotate: counter }],
                          }}
                        >
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: 0,
                              right: 0,
                              top: 0,
                              height: size * 0.5,
                              backgroundColor: 'rgba(150,255,160,0.06)',
                            }}
                          />
                          <View
                            style={{
                              position: 'absolute',
                              left: size * 0.09,
                              top: size * 0.09,
                              width: size * 0.82,
                              height: size * 0.82,
                              borderRadius: size * 0.19,
                              overflow: 'hidden',
                              backgroundColor: '#03100a',
                            }}
                          >
                            <Avatar
                              agent={agent}
                              size={size * 0.82}
                              onDark
                              tint={`${energy}33`}
                              ink={energy}
                            />
                            <View
                              pointerEvents="none"
                              style={{
                                position: 'absolute',
                                left: 0,
                                top: 0,
                                right: 0,
                                bottom: 0,
                                backgroundColor: isSel ? 'rgba(4,22,8,0)' : 'rgba(4,22,8,0.34)',
                              }}
                            />
                          </View>
                        </Animated.View>
                        {agent.unread ? (
                          <Animated.View
                            style={{
                              position: 'absolute',
                              top: -3,
                              right: -3,
                              minWidth: 15,
                              height: 15,
                              paddingHorizontal: 3,
                              borderRadius: 8,
                              backgroundColor: energy,
                              alignItems: 'center',
                              justifyContent: 'center',
                              transform: [{ rotate: counter }],
                            }}
                          >
                            <Text style={{ fontSize: 9, fontWeight: '800', color: FACE.bg }}>
                              {agent.unread}
                            </Text>
                          </Animated.View>
                        ) : null}
                      </Animated.View>
                    </Pressable>
                  );
                })}
              </Animated.View>

              {/* the seated agent, lit on its platform */}
              <Animated.View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  left: wheelSize / 2 - hub / 2,
                  top: wheelSize / 2 - hub / 2,
                  width: hub,
                  height: hub,
                  alignItems: 'center',
                  opacity: hubFade,
                  transform: [{ scale: hubScale }],
                }}
              >
                <Animated.View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: -hub * 0.18,
                    top: -hub * 0.18,
                    width: hub * 1.36,
                    height: hub * 1.36,
                    borderRadius: hub,
                    backgroundColor: energy,
                    opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.06, 0.14] }),
                  }}
                />
                <Pressable
                  onPress={() => {
                    closeWheel();
                    if (sel) onOpen(sel);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={sel ? `Open ${sel.name}` : 'Open agent'}
                  style={{
                    width: hub,
                    height: hub,
                    borderRadius: hub,
                    borderWidth: 2,
                    borderColor: energy,
                    backgroundColor: '#03130a',
                    padding: 3,
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  {sel ? (
                    <Avatar
                      agent={sel}
                      size={hub - 10}
                      onDark
                      tint={`${energy}26`}
                      ink={energy}
                    />
                  ) : null}
                </Pressable>
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: -hub * 0.14,
                    top: hub * 0.84,
                    width: hub * 1.28,
                    height: 17,
                    borderRadius: 17,
                    backgroundColor: energy,
                    opacity: 0.14,
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: hub * 0.11,
                    top: hub * 0.88,
                    width: hub * 0.78,
                    height: 9,
                    borderRadius: 9,
                    backgroundColor: energy,
                    opacity: 0.3,
                  }}
                />
              </Animated.View>

              {/* the seated agent's name, on the lower rim clear of the seats */}
              <Animated.Text
                pointerEvents="none"
                numberOfLines={1}
                style={{
                  position: 'absolute',
                  top: wheelSize * 0.9,
                  left: wheelSize * 0.2,
                  width: wheelSize * 0.6,
                  textAlign: 'center',
                  fontSize: 10,
                  fontWeight: '800',
                  letterSpacing: 1.6,
                  color: energy,
                  textTransform: 'uppercase',
                  opacity: nameFade,
                }}
              >
                {sel?.name ?? ''}
              </Animated.Text>
            </Animated.View>

            <Animated.View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                right: 5,
                top: 5,
                opacity: unfurl.interpolate({
                  inputRange: [0.45, 0.9],
                  outputRange: [0, 1],
                  extrapolate: 'clamp',
                }),
              }}
            >
              <Pressable
                onPress={closeWheel}
                accessibilityRole="button"
                accessibilityLabel="Close agent dial"
                hitSlop={10}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: '#04100a',
                  borderWidth: 1,
                  borderColor: 'rgba(190,240,200,0.18)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="close" size={15} color="#cfe6d2" />
              </Pressable>
            </Animated.View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

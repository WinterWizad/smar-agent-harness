import React from 'react';
import { Animated, View } from 'react-native';

/**
 * The Omnitrix face, in its idle state: no alien is riding on it, so the
 * screen is the green with the black hourglass cut into it - two triangles
 * meeting at the middle, the way the watch reads when it is waiting.
 *
 * Everything is square with the world: the waist of the hourglass runs
 * up/down and the screen sits level, so nothing tips into a diagonal.
 */

const GREEN = '#a2e32e';
const GLOW = '#c6f271';
const BLACK = '#0b0b0c';

export interface OmnitrixFaceProps {
  /** The diameter of the face. */
  size: number;
  /** The energy clock, so the green breathes. */
  glow?: Animated.Value;
}

export function OmnitrixFace({ size, glow }: OmnitrixFaceProps) {
  const r = size / 2;
  // A hairline of housing between the green screen and the bezel.
  const rim = size * 0.018;
  const screen = size - rim * 2;
  const sr = screen / 2;

  // The hourglass: each triangle spans the screen from edge to edge and comes
  // to a point at the middle, so the two meet in the waist.
  const base = screen * 0.995;
  const height = (screen / 2) * 1.01;
  const leg = base / 2;

  return (
    <View pointerEvents="none" style={{ width: size, height: size }}>
      {/* the housing the screen is seated in */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: size,
          height: size,
          borderRadius: r,
          backgroundColor: '#070809',
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: rim,
          top: rim,
          width: screen,
          height: screen,
          borderRadius: sr,
          backgroundColor: GREEN,
          overflow: 'hidden',
        }}
      >
        {/* the screen carries the light */}
        {glow ? (
          <Animated.View
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: screen,
              height: screen,
              backgroundColor: GLOW,
              opacity: glow.interpolate({
                inputRange: [0, 1],
                outputRange: [0.08, 0.22],
              }),
            }}
          />
        ) : null}
        {/* the hourglass: one triangle hanging from the top, one rising from
            the bottom, meeting at the waist */}
        <View
          style={{
            position: 'absolute',
            left: sr - leg,
            top: 0,
            width: 0,
            height: 0,
            borderLeftWidth: leg,
            borderRightWidth: leg,
            borderTopWidth: height,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderTopColor: BLACK,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: sr - leg,
            top: screen - height,
            width: 0,
            height: 0,
            borderLeftWidth: leg,
            borderRightWidth: leg,
            borderBottomWidth: height,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderBottomColor: BLACK,
          }}
        />
      </View>
      {/* the bevel where the screen meets its housing */}
      <View
        style={{
          position: 'absolute',
          left: rim,
          top: rim,
          width: screen,
          height: screen,
          borderRadius: sr,
          borderWidth: Math.max(1, size * 0.006),
          borderColor: 'rgba(0,0,0,0.55)',
        }}
      />
    </View>
  );
}

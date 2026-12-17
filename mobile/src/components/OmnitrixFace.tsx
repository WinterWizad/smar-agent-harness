import React from 'react';
import { Animated, View } from 'react-native';

/**
 * The Omnitrix face, in its idle state: no alien is riding on it, so the
 * screen is green with the black hourglass laid over it - two blades that
 * meet at the waist and run out to the rim.
 *
 * Each blade is a slice of the screen itself (a quarter cut from the middle),
 * so its outer edge follows the screen's arc instead of stopping on a straight
 * chord. The green is the screen showing between the two blades.
 */

const GREEN = '#a2e32e';
const GLOW = '#c6f271';
const BLACK = '#050607';

export interface OmnitrixFaceProps {
  /** The diameter of the face. */
  size: number;
  /** The energy clock, so the green breathes. */
  glow?: Animated.Value;
}

/**
 * One blade of the hourglass: a quarter of the screen, apex on the centre and
 * its arc running along the rim. The quadrant clip gives the two straight
 * sides; the disc inside it gives the arc.
 */
function Blade({ size, rotate }: { size: number; rotate: string }) {
  const r = size / 2;
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: size,
        height: size,
        transform: [{ rotate }],
      }}
    >
      {/* the quadrant the blade is cut from - its corner sits on the centre */}
      <View
        style={{
          position: 'absolute',
          left: r,
          top: 0,
          width: r,
          height: r,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            position: 'absolute',
            left: -r,
            top: 0,
            width: size,
            height: size,
            borderRadius: r,
            backgroundColor: BLACK,
          }}
        />
      </View>
    </View>
  );
}

export function OmnitrixFace({ size, glow }: OmnitrixFaceProps) {
  const r = size / 2;
  // A hairline of housing between the screen and the bezel.
  const rim = size * 0.018;
  const screen = size - rim * 2;
  const sr = screen / 2;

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
        {/* the hourglass: two blades cut like slices, meeting at the waist,
            their arcs running right out to the rim */}
        <Blade size={screen} rotate="-45deg" />
        <Blade size={screen} rotate="135deg" />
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

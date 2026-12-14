import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ARMOUR, CANVAS, ENGRAVED, SHELL } from './watchMaterial';

/**
 * Hardware for the device-mode chrome.
 *
 * The top bar is the watch's **upper strap** and the navigation is its
 * **lower band**. They are not app chrome that has been recoloured: both are
 * cut from the same stock as the case (see `watchMaterial`), they carry the
 * reference's grey armour plates and machined ribs, and green is used only
 * for energy - a lit bead, an energised socket.
 */
export { ENGRAVED };

export const WATCH = {
  ...SHELL,
  silver: ARMOUR.rib,
  silverDim: ARMOUR.ribDim,
  glass: '#0a0c0d',
  ink: ENGRAVED.color,
  canvas: CANVAS,
} as const;

/**
 * The indicator bead, built to the same geometry as the lamps that flank the
 * dial on the reference watch: a bead in a dark well inside a metal ring.
 */
export function WatchLamp({ color, size = 9 }: { color: string; size?: number }) {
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
          backgroundColor: color,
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
            backgroundColor: '#ffffff',
            opacity: 0.72,
          }}
        />
      </View>
      <View
        style={{
          position: 'absolute',
          width: size * 0.92,
          height: size * 0.92,
          borderRadius: size,
          borderWidth: 1,
          borderColor: '#3d4347',
        }}
      />
    </View>
  );
}

/**
 * A crown: a knurled knob on the case edge. The teeth are notches cut into a
 * silver ring, so it reads as machined metal rather than a sunburst.
 */
export function WatchCrownButton({
  icon,
  label,
  onPress,
  color,
  active,
  size = 34,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  color: string;
  active?: boolean;
  size?: number;
}) {
  const teeth = 12;
  const ring = size / 2;
  const band = size * 0.86; // the silver ring the notches are cut into
  const toothR = band / 2 - 1;
  const toothH = size * 0.13;
  const toothW = Math.max(1.5, size * 0.055);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({ width: size, height: size, opacity: pressed ? 0.6 : 1 })}
    >
      {/* the knob body */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: size,
          height: size,
          borderRadius: ring,
          backgroundColor: SHELL.shade,
          borderWidth: 1,
          borderColor: active ? `${color}88` : SHELL.hi,
        }}
      />
      {/* the silver ring */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: (size - band) / 2,
          top: (size - band) / 2,
          width: band,
          height: band,
          borderRadius: band,
          borderWidth: 2,
          borderColor: active ? `${color}99` : ARMOUR.rib,
          opacity: active ? 0.9 : 0.6,
        }}
      />
      {/* knurling: notches cut into the ring */}
      {Array.from({ length: teeth }).map((_, i) => {
        const a = (i / teeth) * Math.PI * 2;
        return (
          <View
            key={`tooth-${i}`}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: ring + toothR * Math.sin(a) - toothW / 2,
              top: ring - toothR * Math.cos(a) - toothH / 2,
              width: toothW,
              height: toothH,
              borderRadius: 1,
              backgroundColor: SHELL.edge,
              opacity: 0.8,
              transform: [{ rotate: `${(a * 180) / Math.PI}deg` }],
            }}
          />
        );
      })}
      {/* the well the glyph sits in */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.18,
          top: size * 0.18,
          width: size * 0.64,
          height: size * 0.64,
          borderRadius: size,
          backgroundColor: WATCH.glass,
          borderWidth: 1,
          borderColor: SHELL.edge,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 2,
            right: 2,
            top: 2,
            height: size * 0.2,
            borderRadius: size,
            backgroundColor: 'rgba(255,255,255,0.05)',
          }}
        />
        <Ionicons name={icon} size={size * 0.4} color={active ? color : ARMOUR.rib} />
      </View>
    </Pressable>
  );
}

/**
 * A readout milled into the strap: the lamp sits in its own well and the
 * label is engraved beside it, the way a gauge is cut into a watch case.
 */
export function WatchReadout({
  label,
  color,
}: {
  label: string;
  color: string;
}) {
  return (
    <View style={styles.readout}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 3,
          right: 3,
          top: 3,
          height: 9,
          borderRadius: 5,
          backgroundColor: 'rgba(255,255,255,0.05)',
        }}
      />
      <WatchLamp color={color} size={9} />
      <Text style={{ ...ENGRAVED, fontSize: 9, fontWeight: '800', letterSpacing: 1.5 }}>
        {label}
      </Text>
    </View>
  );
}

/**
 * The upper strap: the band above the case.
 *
 * It is cut from the same charcoal as the case, carries the reference's
 * faceted grey armour plates at its ends, and terminates in the light rib
 * that runs down the case into the band.
 */
export function WatchStrap({ children, style }: { children: React.ReactNode; style?: any }) {
  return (
    <View style={[styles.strap, style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {/* the strap's top bevel catching the light */}
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 2, backgroundColor: ARMOUR.rib, opacity: 0.18 }} />
        <View style={{ position: 'absolute', left: 0, right: 0, top: 2, height: 1, backgroundColor: SHELL.edge }} />
        {/* faceted grey armour plates at the strap's ends */}
        <View style={styles.plateLeft} />
        <View style={styles.plateRight} />
        {/* the cut where the strap is severed to meet the case */}
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: ARMOUR.rib, opacity: 0.2 }} />
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 2, height: 1, backgroundColor: SHELL.edge }} />
      </View>
      {children}
      {/* the light rib that runs from the strap down the case into the band */}
      <View pointerEvents="none" style={styles.rib}>
        <View
          style={{
            width: 13,
            height: '100%',
            backgroundColor: ARMOUR.rib,
            opacity: 0.32,
            transform: [{ skewX: '-4deg' }],
          }}
        />
      </View>
    </View>
  );
}

/**
 * The lower band: the strap under the case, cut into segments by light grey
 * ribs, each segment carrying its glyph in a recessed socket.
 */
export function WatchBand({
  children,
  bottomInset = 0,
}: {
  children: React.ReactNode;
  bottomInset?: number;
}) {
  const segments = React.Children.toArray(children);
  return (
    <View style={[styles.band, bottomInset ? { paddingBottom: bottomInset } : null]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {/* the band's upper seam, where the case is riveted on */}
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 2, backgroundColor: ARMOUR.rib, opacity: 0.22 }} />
        <View style={{ position: 'absolute', left: 0, right: 0, top: 2, height: 1, backgroundColor: SHELL.edge }} />
        {/* the band's end links */}
        <View style={styles.linkLeft} />
        <View style={styles.linkRight} />
        {/* the band's underside in shadow */}
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 16, backgroundColor: 'rgba(0,0,0,0.38)' }} />
      </View>
      {segments.map((segment, index) => (
        <React.Fragment key={`band-segment-${index}`}>
          {index > 0 ? <View style={styles.separator} /> : null}
          {segment}
        </React.Fragment>
      ))}
    </View>
  );
}

/** The recessed socket a band segment's glyph sits in. */
export function WatchSocket({
  children,
  active,
  color,
  width = 40,
  height = 30,
}: {
  children: React.ReactNode;
  active?: boolean;
  color: string;
  width?: number;
  height?: number;
}) {
  return (
    <View
      style={{
        width,
        height,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? `${color}1a` : WATCH.glass,
        borderWidth: 1,
        borderColor: active ? `${color}` : '#2b3135',
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 4,
          right: 4,
          top: 2,
          height: 7,
          borderRadius: 6,
          backgroundColor: 'rgba(255,255,255,0.05)',
        }}
      />
      {/* the lit lower edge of an energised socket */}
      {active ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 2,
            height: 1,
            borderRadius: 1,
            backgroundColor: color,
            opacity: 0.8,
          }}
        />
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  strap: {
    backgroundColor: SHELL.shade,
    borderBottomWidth: 0,
    overflow: 'visible',
  },
  band: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: SHELL.shade,
    borderTopWidth: 0,
    overflow: 'visible',
  },
  readout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 5,
    backgroundColor: WATCH.glass,
    borderWidth: 1,
    borderColor: SHELL.hi,
  },
  /** The strap's left end link: a faceted grey plate. */
  plateLeft: {
    position: 'absolute',
    left: -6,
    top: 3,
    bottom: 3,
    width: 30,
    backgroundColor: ARMOUR.rib,
    opacity: 0.2,
    transform: [{ skewX: '-14deg' }],
  },
  plateRight: {
    position: 'absolute',
    right: -6,
    top: 3,
    bottom: 3,
    width: 30,
    backgroundColor: ARMOUR.rib,
    opacity: 0.2,
    transform: [{ skewX: '14deg' }],
  },
  /** The light rib leaving the strap to run down the case. */
  rib: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -18,
    height: 18,
    alignItems: 'center',
  },
  /** The neck the strap is riveted to: the case's upper shoulder. */
  neck: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -26,
    height: 26,
    alignItems: 'center',
  },
  /** The band's end links: grey plates capping each side of the band. */
  linkLeft: {
    position: 'absolute',
    left: -5,
    top: 4,
    bottom: 0,
    width: 24,
    backgroundColor: ARMOUR.rib,
    opacity: 0.22,
    transform: [{ skewX: '-12deg' }],
  },
  linkRight: {
    position: 'absolute',
    right: -5,
    top: 4,
    bottom: 0,
    width: 24,
    backgroundColor: ARMOUR.rib,
    opacity: 0.22,
    transform: [{ skewX: '12deg' }],
  },
  /** A machined rib cutting the band into segments. */
  separator: {
    width: 3,
    backgroundColor: 'rgba(185,192,197,0.30)',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(0,0,0,0.5)',
  },
});

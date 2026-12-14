/**
 * The watch's material spec.
 *
 * Device mode is not "the app, themed green". It is one piece of hardware:
 * a moulded charcoal case, a machined bezel, a silver-armoured strap and a
 * band, with green reserved for energy. Every part of the device face - the
 * dial, the case, the upper strap (the top bar) and the lower band (the
 * navigation) - is cut from these sheets, so the chrome is literally the
 * same stock as the watch rather than a copy of its colours.
 */

/** The device face: dark, regardless of the app theme. */
export const FACE = {
  bg: '#05090b',
  text: '#f4fbf6',
  text2: 'rgba(240,250,244,0.78)',
  muted: 'rgba(232,246,238,0.52)',
  hair: 'rgba(232,246,238,0.14)',
} as const;

/** Moulded charcoal shell: the case body and the strap/band stock. */
export const SHELL = {
  edge: '#08090a',
  shade: '#131618',
  body: '#1e2225',
  light: '#24292d',
  hi: '#464e55',
} as const;

/** Machined bezel ring: black housing wall with one steel edge. */
export const METAL = {
  hi: '#4b5359',
  mid: '#1b1f22',
  lo: '#0d1012',
} as const;

/** Band plates / circuit inlay. */
export const NAVY = {
  well: '#14171a',
  line: '#2b3135',
  glow: '#8bff5a',
} as const;

/**
 * The light grey armour of the reference: the rib that runs down the case
 * into the band, the bevel down the rail edges, and the strips that cut the
 * strap and band into segments. Grey is structure; green is only energy.
 */
export const ARMOUR = {
  rib: '#b9c0c5',
  ribDim: '#8d959a',
  bevel: '#aab2b7',
} as const;

/** The slab the whole page sits on - the case, the strap and the band. */
export const CANVAS = '#0d1012';

/** Engraved lettering on the case: a bright face with a cut shadow below. */
export const ENGRAVED = {
  color: '#e6ecee',
  textShadowColor: 'rgba(0,0,0,0.85)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 1,
} as const;

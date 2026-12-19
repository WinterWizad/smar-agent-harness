/**
 * Build flavor.
 *
 * SMAR has one codebase and two products:
 *  - the normal build (Expo Go / Play): no Linux terminal, no engine, no
 *    Power-only native modules;
 *  - the Power build (GitHub sideload): the Terminal tab, the engine client,
 *    and the browser automation UI.
 *
 * The flag is baked in at bundle time from `EXPO_PUBLIC_SMAR_POWER`, so the
 * normal build's code paths are unchanged when it is absent. Native isolation
 * (Gradle flavors, Power-only dependencies) builds on this same flag; see
 * docs/POWER-BUILD.md.
 */
/**
 * Direct member access on purpose: Expo's bundler only inlines
 * `process.env.EXPO_PUBLIC_*` when it appears literally, and a release
 * (Hermes) build has no `process.env` at runtime.
 */
const BUILT_IN_FLAG = process.env.EXPO_PUBLIC_SMAR_POWER;

export function isPowerBuild(env: Record<string, string | undefined> = { EXPO_PUBLIC_SMAR_POWER: BUILT_IN_FLAG }): boolean {
  const value = env.EXPO_PUBLIC_SMAR_POWER;
  return value === '1' || value === 'true';
}

export const POWER_BUILD = isPowerBuild();

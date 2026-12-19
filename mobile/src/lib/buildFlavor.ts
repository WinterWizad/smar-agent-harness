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
export function isPowerBuild(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.EXPO_PUBLIC_SMAR_POWER;
  return value === '1' || value === 'true';
}

export const POWER_BUILD = isPowerBuild();

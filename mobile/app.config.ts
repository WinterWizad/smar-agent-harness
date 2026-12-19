import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Dynamic Expo config.
 *
 * The normal build is exactly app.json. The Power build
 * (EXPO_PUBLIC_SMAR_POWER=1) additionally declares the permission it needs to
 * install the Linux engine APK, and records the flavor in `extra`. The
 * application id is deliberately unchanged: Power replaces a GitHub-signed
 * sideload and keeps its data (docs/POWER-BUILD.md).
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const raw = process.env.EXPO_PUBLIC_SMAR_POWER;
  const power = raw === '1' || raw === 'true';
  const permissions = config.android?.permissions ?? [];
  const plugins = config.plugins ?? [];
  const needsInstall = power && !permissions.includes('android.permission.REQUEST_INSTALL_PACKAGES');
  return {
    ...config,
    name: config.name ?? 'SMAR',
    slug: config.slug ?? 'smar',
    // The engine bridge is Power-only; the normal build keeps its old plugins.
    plugins: power ? [...plugins, './plugins/withSmarEngine'] : plugins,
    extra: { ...config.extra, ...(power ? { powerBuild: true } : {}) },
    android: {
      ...config.android,
      package: config.android?.package ?? 'com.smar.harness',
      permissions: needsInstall
        ? [...permissions, 'android.permission.REQUEST_INSTALL_PACKAGES']
        : permissions,
    },
  };
};

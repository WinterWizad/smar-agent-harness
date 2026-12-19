#!/usr/bin/env node
/**
 * Checks the withSmarEngine config plugin without Gradle.
 *
 * Runs every mod against a fake android project and asserts what prebuild
 * would produce: the AIDL + Kotlin bridge copied in, the permission and
 * package visibility declared, the package registered once, and AIDL enabled
 * once (every patch is idempotent).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const withSmarEngine = require('../plugins/withSmarEngine.js');

const config = withSmarEngine({ name: 'test', slug: 'test' });
const mods = config.mods.android;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smar-plugin-'));
const base = { ...config, modRequest: { platformProjectRoot: root, projectRoot: root } };

try {
  const javaDir = path.join(root, 'app', 'src', 'main', 'java', 'com', 'smar', 'harness');
  fs.mkdirSync(javaDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'app', 'build.gradle'), 'android {\n}\n');
  const mainApplication = [
    'import expo.modules.ExpoReactHostFactory',
    '',
    'class MainApplication {',
    '  val packages = PackageList(this).packages.apply {',
    '  }',
    '}',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(javaDir, 'MainApplication.kt'), mainApplication);

  // 1. Sources are copied into the generated project.
  await mods.dangerous(base);
  assert.ok(
    fs.existsSync(path.join(root, 'app', 'src', 'main', 'aidl', 'com', 'smar', 'harness', 'linux', 'ipc', 'ISmarEngine.aidl')),
    'the engine AIDL is copied',
  );
  assert.ok(
    fs.existsSync(path.join(root, 'app', 'src', 'main', 'aidl', 'com', 'smar', 'harness', 'linux', 'ipc', 'IEngineEvents.aidl')),
    'the events AIDL is copied',
  );
  for (const name of ['EngineConnection.kt', 'SmarEngineModule.kt', 'SmarEnginePackage.kt']) {
    assert.ok(
      fs.existsSync(path.join(root, 'app', 'src', 'main', 'java', 'com', 'smar', 'harness', 'engine', name)),
      `${name} is copied`,
    );
  }

  // 2. Manifest: signature permission + engine package visibility, once.
  let manifestResult = await mods.manifest({ ...base, modResults: { manifest: {} } });
  manifestResult = await mods.manifest(manifestResult);
  const manifest = manifestResult.modResults.manifest;
  assert.equal(
    manifest['uses-permission'].filter((item) => item.$['android:name'] === 'com.smar.harness.permission.BIND_ENGINE').length,
    1,
    'BIND_ENGINE is declared once',
  );
  assert.equal(
    manifest.queries.filter((query) => (query.package ?? []).some((item) => item.$['android:name'] === 'com.smar.harness.linux'))
      .length,
    1,
    'the engine package is visible once',
  );

  // 3. MainApplication registration, once.
  let appResult = await mods.mainApplication({ ...base, modResults: { contents: mainApplication } });
  assert.match(appResult.modResults.contents, /import com\.smar\.harness\.engine\.SmarEnginePackage/);
  assert.match(appResult.modResults.contents, /add\(SmarEnginePackage\(\)\)/);
  appResult = await mods.mainApplication(appResult);
  assert.equal((appResult.modResults.contents.match(/add\(SmarEnginePackage\(\)\)/g) ?? []).length, 1);

  // 4. AIDL build feature, once.
  let gradleResult = await mods.appBuildGradle({ ...base, modResults: { contents: 'android {\n}\n' } });
  assert.match(gradleResult.modResults.contents, /buildFeatures \{\s*aidl true/s);
  gradleResult = await mods.appBuildGradle(gradleResult);
  assert.equal((gradleResult.modResults.contents.match(/aidl true/g) ?? []).length, 1);

  console.log('SMAR-ENGINE-PLUGIN CHECKS OK');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

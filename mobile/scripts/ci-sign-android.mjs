#!/usr/bin/env node
/**
 * Sign an Expo-generated Android project with the SMAR release keystore.
 *
 * `npx expo prebuild` writes a `release` build type that is signed with the
 * throwaway debug key. That works for a first install, but every later build
 * would have a different signature and Android would refuse to upgrade the
 * app. This script swaps in the long-lived release key so:
 *
 *   - every CI build has the SAME signature (install over the old app works)
 *   - the key itself never lives in the repository (it comes from env vars)
 *
 * Usage (CI):
 *   ANDROID_KEYSTORE_BASE64=... ANDROID_KEYSTORE_PASSWORD=... \
 *   ANDROID_KEY_ALIAS=... ANDROID_KEY_PASSWORD=... \
 *   node scripts/ci-sign-android.mjs android
 *
 * It writes:
 *   android/app/smar-release.keystore  (decoded from ANDROID_KEYSTORE_BASE64)
 *   android/keystore.properties         (passwords, runner-local only)
 * and patches android/app/build.gradle to use it for the release build type.
 */
import fs from 'node:fs';
import path from 'node:path';

const androidDir = path.resolve(process.argv[2] ?? 'android');
const appDir = path.join(androidDir, 'app');
const gradleFile = path.join(appDir, 'build.gradle');
const propsFile = path.join(androidDir, 'keystore.properties');
const keystoreName = 'smar-release.keystore';

const required = ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS'];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing env var(s): ${missing.join(', ')}`);
  process.exit(1);
}
if (!fs.existsSync(gradleFile)) {
  console.error(`No ${gradleFile} - run "npx expo prebuild --platform android" first.`);
  process.exit(1);
}

const storePassword = process.env.ANDROID_KEYSTORE_PASSWORD;
const keyPassword = process.env.ANDROID_KEY_PASSWORD || storePassword;
const alias = process.env.ANDROID_KEY_ALIAS;

// 1. Decode the keystore next to the app module.
const keystoreBytes = Buffer.from(process.env.ANDROID_KEYSTORE_BASE64, 'base64');
if (keystoreBytes.length < 1000) {
  console.error('ANDROID_KEYSTORE_BASE64 does not look like a keystore.');
  process.exit(1);
}
fs.writeFileSync(path.join(appDir, keystoreName), keystoreBytes);

// 2. Passwords live in a runner-local properties file, never in git.
fs.writeFileSync(
  propsFile,
  [
    `storeFile=${keystoreName}`,
    `storePassword=${storePassword}`,
    `keyAlias=${alias}`,
    `keyPassword=${keyPassword}`,
    '',
  ].join('\n'),
);

/** Find a Groovy block that starts with `name {` and return its body range. */
function findBlock(text, name, from = 0) {
  const pattern = new RegExp(`(^|[^\\w.])${name}\\s*\\{`, 'g');
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return null;
  const open = text.indexOf('{', match.index);
  let depth = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let quote = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { start: open + 1, end: i, blockStart: match.index, open, close: i };
    }
  }
  return null;
}

/** The body of the `release` signing config (everything between the braces). */
const releaseConfigBody = `
            // Added by scripts/ci-sign-android.mjs - stable SMAR release key.
            def releaseProps = new Properties()
            def releasePropsFile = rootProject.file('keystore.properties')
            if (releasePropsFile.exists()) {
                releasePropsFile.withInputStream { releaseProps.load(it) }
            }
            storeFile file(releaseProps.getProperty('storeFile', '${keystoreName}'))
            storePassword releaseProps.getProperty('storePassword', '')
            keyAlias releaseProps.getProperty('keyAlias', '')
            keyPassword releaseProps.getProperty('keyPassword', '')
        `;

let gradle = fs.readFileSync(gradleFile, 'utf8');
const before = gradle;

// A) signingConfigs { ... } -> add (or replace) a release signing config.
const signing = findBlock(gradle, 'signingConfigs');
if (!signing) {
  console.error('Could not find signingConfigs in build.gradle - template changed?');
  process.exit(1);
}
const existingRelease = findBlock(gradle, 'release', signing.start);
if (existingRelease && existingRelease.start < signing.end) {
  gradle = gradle.slice(0, existingRelease.start) + releaseConfigBody + gradle.slice(existingRelease.end);
} else {
  // Insert before the closing brace's own indentation so the block stays tidy.
  let insertAt = signing.end;
  while (insertAt > signing.start && /\s/.test(gradle[insertAt - 1])) insertAt--;
  gradle =
    gradle.slice(0, insertAt) +
    `\n        release {` +
    releaseConfigBody +
    `}` +
    gradle.slice(insertAt);
}

// B) buildTypes { release { ... } } -> point it at signingConfigs.release.
const buildTypes = findBlock(gradle, 'buildTypes');
if (!buildTypes) {
  console.error('Could not find buildTypes in build.gradle - template changed?');
  process.exit(1);
}
const releaseType = findBlock(gradle, 'release', buildTypes.start);
if (!releaseType || releaseType.start > buildTypes.end) {
  console.error('Could not find the release build type in build.gradle.');
  process.exit(1);
}
const releaseBody = gradle.slice(releaseType.start, releaseType.end);
if (!releaseBody.includes('signingConfig signingConfigs.release')) {
  const patched = releaseBody.replace(
    /signingConfig\s+signingConfigs\.debug/,
    'signingConfig signingConfigs.release',
  );
  if (patched === releaseBody) {
    console.error('No "signingConfig signingConfigs.debug" line inside the release build type.');
    process.exit(1);
  }
  gradle = gradle.slice(0, releaseType.start) + patched + gradle.slice(releaseType.end);
}

if (gradle === before) {
  console.log('build.gradle already signed - nothing to patch.');
} else {
  fs.writeFileSync(gradleFile, gradle);
  console.log('Patched android/app/build.gradle to sign release with the SMAR release key.');
}
console.log(`Keystore : ${path.join(appDir, keystoreName)} (${keystoreBytes.length} bytes)`);
console.log(`Alias    : ${alias}`);
console.log(`Props    : ${propsFile}`);

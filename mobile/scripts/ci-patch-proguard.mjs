#!/usr/bin/env node
/**
 * Add ProGuard keep rules for libraries that instantiate classes by
 * reflection, then run minifyEnabled on the Expo-generated project.
 *
 * Why: WorkManager (used by expo-background-task) loads
 * androidx.work.impl.WorkDatabase_Impl via Class.getDeclaredConstructor().
 * R8 does not see that call and strips the no-arg constructor, so the app
 * crashes at startup with:
 *   NoSuchMethodException: androidx.work.impl.WorkDatabase_Impl.<init> []
 *
 * Usage (CI, after expo prebuild):
 *   node scripts/ci-patch-proguard.mjs android
 */
import fs from 'node:fs';
import path from 'node:path';

const androidDir = path.resolve(process.argv[2] ?? 'android');
const proguardFile = path.join(androidDir, 'app', 'proguard-rules.pro');
const appGradle = path.join(androidDir, 'app', 'build.gradle');

if (!fs.existsSync(appGradle)) {
  console.error(`No ${appGradle} - run "npx expo prebuild --platform android" first.`);
  process.exit(1);
}

const keepRules = `
# --- SMAR: reflective constructors (added by scripts/ci-patch-proguard.mjs) ---
# WorkManager (expo-background-task) loads WorkDatabase_Impl reflectively;
# Room generated databases and SQLite open helpers use no-arg constructors.
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class androidx.work.impl.** { *; }
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.sqlite.db.SupportSQLiteOpenHelper { <init>(); }
`;

let proguard = fs.existsSync(proguardFile) ? fs.readFileSync(proguardFile, 'utf8') : '';
if (!proguard.includes('SMAR: reflective constructors')) {
  fs.writeFileSync(proguardFile, `${proguard.trimEnd()}\n${keepRules}`);
  console.log('Added WorkManager/Room keep rules to app/proguard-rules.pro');
} else {
  console.log('Keep rules already present - nothing to patch.');
}

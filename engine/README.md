# SMAR Linux Engine

The Android app that runs the Linux environment for SMAR Terminal. It is a
separate package (`com.smar.harness.linux`) with its own UID, no UI and no
access to SMAR's keys or phone data.

Design: `docs/ENGINE-DESIGN.md`. Contracts: `mobile/src/services/terminal/`.

## Build

```bash
cd engine
./gradlew :app:assembleDebug
```

The APK lands in `app/build/outputs/apk/debug/`. Release builds must be signed
with the SMAR release key (the same key as SMAR Power), because Power binds to
the engine through a signature-level permission.

## Status

Skeleton (M1 start): Gradle project, AIDL surface (`ISmarEngine`,
`IEngineEvents`), manifest with the `BIND_ENGINE` signature permission, and a
supervisor/service stub. No PRoot, rootfs, PTY or session logic yet.

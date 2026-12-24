# Current status (2026-12-24)

Branch: `power-terminal-bridge`. Latest commit: `38a611a` (plus uncommitted verification gates & consumer redesign work).

## Done

- Shell: engine APK now bundles PRoot (native libs) + a pinned Debian
  bookworm-slim arm64 rootfs; `RootfsWorker` provisions it through the
  existing journal; new `rootfs.status` / `rootfs.provision` RPC; Power shows a
  one-time "Set up Linux environment" card and polls until ready.
- Absolute symlinks inside the rootfs archive are accepted.
- JS checks pass: `typecheck`, `smoke`, `terminal:check`.
- Engine unit tests + both APK builds pass on GitHub Actions (run 50856191486).
- Both APKs signed with the shared debug key and available in `outputs/`.
- Chat visuals (slices A, B, C) implemented in code: standalone `visual/`
  module, ChatScreen integration, runtime bridge, expanded modal, kill switch,
  settings toggle, smoke tests.
- Pre-output response verification gates (`services/verification/responseGates.ts`)
  and `HiddenVisualProbe` implemented in code.
- Consumer redesign (Phases 0–4, `design/consumer-redesign/REDESIGN-PLAN.md`)
  implemented in `mobile/src/`: 4 tabs (`Home`, `Create`, `Files`, `Settings`),
  `Settings → Advanced` hub (`AdvancedScreen.tsx`), plain-language copy,
  structured File detail cards & editor, collapsed helper work files, grouped
  Helper sheet, and updated E2E tab selectors.
- Off-device checks pass: `tsc --noEmit` (0 errors) and `scripts/smoke.ts`
  (`SMOKE OK`). Not yet committed or device-tested.

## Not done / unverified

- Device run is pending (no phone connected): install both APKs, run setup,
  then `cat /etc/os-release` and `id` (M0 PRoot gate).
- In-app browser WebView runtime (`BrowserRuntime`) is not implemented; the
  browser tab still reports "Browser runtime not connected."
- Packs still need the signed catalog pushed to the engine state directory.
- Chat visuals device QA pending: real Android WebView adversarial suite,
  watchdog, mount gating, expand/reload, backup restore.
- True viewport gating (IntersectionObserver offscreen unmount) not yet
  implemented; only a global cap exists.

## Built apps

- `outputs/smar-engine-debug.apk` (31 MB)
  SHA-256 `9f28550b1f0e3fec4d9689766d348acf4503440e5d721d16f93ae89784d8038f`
- `outputs/smar-power-release.apk` (93 MB)
  SHA-256 `8e42c5e15c31066b45f0fa1752692c169b6b1fa6078a148083e295b647bdba4d`

## Next steps

1. Commit the chat-visuals changes.
2. Install both APKs over the existing apps on the phone.
3. Open `Settings → Advanced → Computer`, tap "Set up Linux environment", wait for completion.
4. Start a shell and run `cat /etc/os-release` and `id`.
5. If PRoot fails, capture logcat and stop; do not weaken the boundary.
6. Implement the browser runtime separately (ADR-0003).
7. Run device QA for chat visuals.
8. Implement true viewport gating with IntersectionObserver.
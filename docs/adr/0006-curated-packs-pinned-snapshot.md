# ADR-0006: Curated tool packs resolved against a pinned Debian snapshot

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0002, ADR-0007

## Context

The base environment is a minimal Debian ARM64 rootfs. Extra capability (Node,
Python/data, documents/OCR, media tools) is installed on demand, under a 2 GB
soft storage budget on a phone. Two forces conflict:

- Reproducibility and support: a known set of versions that the plan can test,
  remove cleanly, and reinstall after a rootfs repair.
- Freedom: the user/agent can run any `apt install`, `npm install`, or `pip
  install` inside the environment.

If packs simply `apt install` from live Debian mirrors, the same manifest yields
different versions over time, dependencies drift, and "remove exactly what this
pack installed" becomes unreliable.

## Decision

- Managed packs are **curated**: each has a manifest with pinned versions,
  download/installed sizes, checksums, the packages/files it owns, its commands,
  a removal list, and declared dependencies on other packs.
- Managed pack packages resolve against a **pinned Debian snapshot**
  (`snapshot.debian.org` with a fixed timestamp), not live mirrors.
- Packs are self-contained under `/opt/smar` where possible (e.g. the Node LTS
  tarball); APT-installed pack packages are recorded so repair can reinstall
  them.
- Removal deletes only files recorded in the manifest (after verifying they are
  unchanged), and refuses when another pack depends on it.
- Arbitrary user installs are allowed and explicitly **unpinned and
  unsupported**: they are the user's data, never auto-deleted, and may be lost
  when the rootfs is repaired or updated (the UI warns first).

## Consequences

Positive:

- Reproducible, testable packs with honest size accounting and clean removal.
- Repair/update behaves predictably (recorded packs restored; user packages
  warned about).
- Storage reservations can be planned before download.

Negative / costs:

- Maintaining manifests and a snapshot pin adds release work.
- Snapshot archives can be slower or unavailable; a fallback policy is needed.
- User-installed tools can conflict with pack versions (PATH precedence must be
  documented and defined).
- Project `node_modules`/venvs are user data and can still grow without bound;
  the manager can only offer cleanup.

Mitigations: manifest validation, dependency/reference checks, PATH precedence
rules, storage reservation ledger, and warnings before repair.

## Alternatives considered

- **Live apt only:** rejected for managed packs; acceptable for user installs.
- **Vendored static binaries for everything:** rejected; too much maintenance
  and license work across the tool set.
- **No packs, base only:** rejected; document/OCR/media/Node jobs are acceptance
  use cases.

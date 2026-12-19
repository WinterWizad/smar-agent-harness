# ADR-0004: Explicit inbox/outbox bridge instead of a live Workspace mount

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0001, ADR-0002

## Context

The Linux environment needs files from SMAR's Workspace (documents, CSVs, images,
attachments) and must hand results back (charts, PDFs, zips, notes). SMAR's
Workspace today is a snapshot of rows/notes in AsyncStorage plus binary blobs on
disk, with folder ownership, write mode, and confirm-before-save rules.

Options:

- **A. Live two-way mount:** refactor Workspace into a real POSIX filesystem and
  bind-mount it into Linux.
- **B. Explicit inbox/outbox:** copy selected files into the environment and
  import results back through the normal Workspace write path.
- **C. No bridge:** the environment cannot see user files.

Option A is a large refactor of the app's core data model, and it would let any
guest process rewrite Workspace files directly, bypassing ownership and write
approvals.

## Decision

Use **B**. Workspace files are sent to `/home/smar/inbox/<batchId>/` through a
Power-initiated, approved, native (ParcelFileDescriptor) transfer with a batch
manifest and hashes. Results are listed from `/home/smar/outbox`, verified, and
imported through the existing Workspace write path with approval and an
idempotency ledger. The Workspace remains canonical; the environment sees copies.
SMAR text that is too large to live in AsyncStorage is stored as a binary entry
with `textOnDisk: true` and read through a bounded paged read tool.

## Consequences

Positive:

- No refactor of the Workspace core; existing folder/write/confirm rules keep
  applying to imports.
- Clear audit trail: exactly what entered and left the environment.
- A compromised shell can only damage copies, not Workspace originals (until the
  user approves an import from outbox).

Negative / costs:

- No automatic sync: the user/agent must explicitly send and import. Iterative
  work on the same file needs repeated transfers.
- Requires batch manifests, hash verification, retention/quotas, an applied-import
  ledger, and crash-safe staging on both sides.
- The Workspace data model still needs a `textOnDisk` representation and
  migration for large imported text.

Mitigations: batch ids, atomic staging renames, hash-checked imports, retention
caps, and crash-point tests (kill at every import step; no duplicate and no
partial file). If real use shows constant syncing is painful, a live mount can be
reconsidered in a new ADR.

## Alternatives considered

- **A. Live mount:** deferred, not rejected forever. It costs a major Workspace
  refactor and weakens the approval path now.
- **C. No bridge:** rejected; document/data work is the main justification for
  the environment.

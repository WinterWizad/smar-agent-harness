/**
 * Engine setup screen model.
 *
 * One place that decides what the Terminal screen says when the Linux engine
 * is not usable yet, composing:
 *
 *  - the runtime engine status (missing/installing/provisioning/repairing/...);
 *  - the provisioning journal's recovery decision from startup;
 *  - a verified newer release (update available);
 *  - storage pressure;
 *  - running sessions (activation cannot proceed while any run).
 *
 * It returns a status, an optional card (title/body/steps/actions) and an
 * optional warning. Actions are filtered by capabilities so the UI never
 * shows a button the engine cannot serve.
 */
import type { EngineStatus } from './runtime';
import type { RecoveryPlan } from './provisioningJournal';
import type { StorageLevel } from './storageLedger';

export type SetupStatus =
  | 'hidden'
  | 'not-installed'
  | 'not-provisioned'
  | 'installing'
  | 'provisioning'
  | 'updating'
  | 'repairing'
  | 'blocked'
  | 'failed'
  | 'ready';

export type SetupActionId = 'install' | 'update' | 'repair' | 'reset' | 'retry' | 'stop-sessions' | 'provision';

export interface SetupAction {
  id: SetupActionId;
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
}

export interface SetupCard {
  title: string;
  body: string;
  steps: string[];
  actions: SetupAction[];
}

export interface EngineSetupModel {
  visible: boolean;
  status: SetupStatus;
  card?: SetupCard;
  warning?: string;
}

export interface EngineSetupCapabilities {
  repair?: boolean;
  reset?: boolean;
  update?: boolean;
}

export interface EngineSetupInput {
  enabled: boolean;
  powerBuild: boolean;
  engine: EngineStatus;
  detail?: string;
  /** Journal recovery decision from startup, if any. */
  recovery?: RecoveryPlan;
  /** A verified newer release, when one is available. */
  release?: { manifestVersion: number; installedManifestVersion: number };
  storage?: { level: StorageLevel };
  runningSessions?: number;
  capabilities?: EngineSetupCapabilities;
}

const INSTALL_ACTION: SetupAction = { id: 'install', label: 'How to install', variant: 'primary' };
const UPDATE_ACTION: SetupAction = { id: 'update', label: 'How to update', variant: 'primary' };
const RETRY_ACTION: SetupAction = { id: 'retry', label: 'Retry', variant: 'primary' };
const REPAIR_ACTION: SetupAction = { id: 'repair', label: 'Repair environment', variant: 'secondary' };
const RESET_ACTION: SetupAction = { id: 'reset', label: 'Reset environment', variant: 'danger' };
const STOP_ACTION: SetupAction = { id: 'stop-sessions', label: 'Stop sessions', variant: 'danger' };
const PROVISION_ACTION: SetupAction = { id: 'provision', label: 'Set up Linux environment', variant: 'primary' };

function storageWarning(level: StorageLevel | undefined): string | undefined {
  if (level === 'over') return 'Storage is over the terminal budget; installs are blocked until space is freed.';
  if (level === 'critical') return 'Storage is nearly full (90% or more of the terminal budget).';
  if (level === 'warning') return 'Storage is at 75% or more of the terminal budget.';
  return undefined;
}

export function buildEngineSetup(input: EngineSetupInput): EngineSetupModel {
  if (!input.enabled || !input.powerBuild) return { visible: false, status: 'hidden' };
  const capabilities = { repair: true, reset: true, update: true, ...input.capabilities };
  const allowed = (action: SetupAction): boolean =>
    action.id === 'repair'
      ? capabilities.repair
      : action.id === 'reset'
        ? capabilities.reset
        : action.id === 'update'
          ? capabilities.update
          : true;
  const card = (value: SetupCard): SetupCard => ({ ...value, actions: value.actions.filter(allowed) });
  const warning = storageWarning(input.storage?.level);
  const sessions = Math.max(0, Math.floor(Number(input.runningSessions) || 0));
  const recovery = input.recovery?.action;

  // A pending activation cannot proceed while sessions run: that wins.
  if (recovery === 'blocked-activation') {
    return {
      visible: true,
      status: 'blocked',
      warning,
      card: card({
        title: 'Sessions are running',
        body: 'The Linux environment has an update ready, but it cannot swap the root filesystem while terminal sessions are running.',
        steps: ['Stop the running sessions (their files are kept).', 'Return here and retry the update.'],
        actions: [STOP_ACTION],
      }),
    };
  }

  switch (input.engine) {
    case 'missing':
      return {
        visible: true,
        status: 'not-installed',
        warning,
        card: card({
          title: 'Linux engine not installed',
          body: 'SMAR Terminal runs in a separate engine app so agent code can never read your chats, keys or phone data.',
          steps: [
            'Install SMAR Power and the SMAR Linux Engine from the same GitHub release.',
            'Open Terminal again; the engine is detected automatically.',
          ],
          actions: [INSTALL_ACTION],
        }),
      };
    case 'installing':
      return {
        visible: true,
        status: 'installing',
        warning,
        card: card({
          title: 'Installing the Linux engine',
          body: 'Android is installing the engine app. Keep SMAR open until it finishes.',
          steps: ['Allow "install unknown apps" if Android asks.', 'The engine is detected when the install completes.'],
          actions: [],
        }),
      };
    case 'not-provisioned':
      return {
        visible: true,
        status: 'not-provisioned',
        warning,
        card: card({
          title: 'Linux environment not set up',
          body: 'The engine is installed, but the Debian base (the Linux root filesystem) is not ready yet. Install it once; it stays on this phone.',
          steps: ['Keep about 200 MB of free storage.', 'Tap Set up Linux environment and wait for the one-time setup.'],
          actions: [PROVISION_ACTION],
        }),
      };
    case 'provisioning':
      return {
        visible: true,
        status: 'provisioning',
        warning,
        card: card({
          title: 'Preparing the Linux environment',
          body: 'Unpacking and checking the Debian base. This happens once and can be resumed.',
          steps: ['Stay connected; a large download can resume later.', 'Only files you send to the terminal enter the environment.'],
          actions: [],
        }),
      };
    case 'repairing':
      return {
        visible: true,
        status: 'repairing',
        warning,
        card: card({
          title: 'Repairing the environment',
          body: 'Managed packs are being reinstalled. Your home folder and installed packs are kept; APT packages you installed by hand may be lost.',
          steps: ['Wait for the repair to finish.', 'Retry if it fails again.'],
          actions: [RETRY_ACTION],
        }),
      };
    case 'failed':
      return {
        visible: true,
        status: 'failed',
        warning,
        card: card({
          title: 'The Linux environment needs attention',
          body: input.detail ?? input.recovery?.note ?? 'The last operation failed.',
          steps: ['Check free storage.', 'Retry, or repair if the environment is corrupt.', 'Reset only if repair cannot fix it: it removes files inside Linux, never SMAR Workspace.'],
          actions: [RETRY_ACTION, REPAIR_ACTION, RESET_ACTION],
        }),
      };
    case 'ready': {
      // The journal may still be asking for a retry after a crash.
      if (recovery === 'offer-retry' || recovery === 'repair') {
        return {
          visible: true,
          status: 'failed',
          warning,
          card: card({
            title: recovery === 'repair' ? 'Repair needed' : 'The last job was interrupted',
            body: input.recovery?.note ?? 'A provisioning job did not finish.',
            steps: ['Retry the operation.', 'Repair if it keeps failing.'],
            actions: [RETRY_ACTION, REPAIR_ACTION],
          }),
        };
      }
      const newer =
        input.release !== undefined && input.release.manifestVersion > input.release.installedManifestVersion;
      if (newer) {
        return {
          visible: true,
          status: 'updating',
          warning,
          card: card({
            title: 'Engine update available',
            body: `Installed manifest ${input.release?.installedManifestVersion ?? 0}, release ${input.release?.manifestVersion ?? 0}. You choose when to update; a running environment is never replaced automatically.`,
            steps: ['Stop running sessions if the update asks.', 'Install the update from the GitHub release.'],
            actions: [UPDATE_ACTION],
          }),
        };
      }
      return { visible: true, status: 'ready', warning };
    }
  }
}

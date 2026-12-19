/**
 * Browser data controls.
 *
 * Clearing browsing data is destructive and irreversible for the staged
 * session, so it needs an explicit confirmation that says exactly what will be
 * lost. The controller owns the act (clearData); this module owns the wording
 * and the report of what happened. Pure, so it is smoke-tested.
 */
import type { ClearDataResult, DownloadRecord } from './controller';

export interface ClearDataPreview {
  downloads: number;
  actions: number;
  hasPage: boolean;
  /** Something beyond cookies/cache will be lost. */
  hasWork: boolean;
  summary: string;
}

/** What the confirmation would clear, in user terms. */
export function previewClearData(input: {
  downloads: DownloadRecord[];
  activeActions: number;
  hasPage: boolean;
}): ClearDataPreview {
  const downloads = input.downloads.filter(
    (item) => item.status !== 'imported' && item.status !== 'discarded',
  ).length;
  const actions = Math.max(0, Math.floor(Number(input.activeActions) || 0));
  const hasPage = input.hasPage === true;
  const parts = [
    ...(hasPage ? ['the open page'] : []),
    ...(actions ? [`${actions} agent action${actions === 1 ? '' : 's'}`] : []),
    ...(downloads ? [`${downloads} staged download${downloads === 1 ? '' : 's'}`] : []),
  ];
  return {
    downloads,
    actions,
    hasPage,
    hasWork: downloads > 0 || actions > 0 || hasPage,
    summary: parts.length
      ? `This clears ${parts.join(', ')}. Cookies and cache are cleared too.`
      : 'Nothing is staged; cookies and cache are still cleared.',
  };
}

export interface ClearDataReport {
  cleared: boolean;
  tone: 'ok' | 'info' | 'warning';
  summary: string;
  needsProfileClear: boolean;
  cancelled: number;
  discarded: number;
}

/** Turns the controller's result into what the panel shows. */
export function describeClearData(result: ClearDataResult): ClearDataReport {
  const cancelled = Math.max(0, Math.floor(Number(result.cancelled) || 0));
  const discarded = Math.max(0, Math.floor(Number(result.discarded) || 0));
  if (!result.cleared) {
    return {
      cleared: false,
      tone: 'info',
      summary: 'Nothing was cleared.',
      needsProfileClear: false,
      cancelled: 0,
      discarded: 0,
    };
  }
  const parts = [
    ...(cancelled ? [`${cancelled} action${cancelled === 1 ? '' : 's'} cancelled`] : []),
    ...(discarded ? [`${discarded} download${discarded === 1 ? '' : 's'} discarded`] : []),
  ];
  return {
    cleared: true,
    tone: cancelled || discarded ? 'warning' : 'ok',
    summary: `Browser data cleared${parts.length ? `: ${parts.join(', ')}` : ''}.`,
    needsProfileClear: result.needsProfileClear === true,
    cancelled,
    discarded,
  };
}

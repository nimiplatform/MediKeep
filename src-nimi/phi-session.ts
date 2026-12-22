import type { NimiScopeChangeReason } from '@nimiplatform/app-shell';
import type { LiveHealthContext } from './health-copilot.js';

export const SIGNED_OUT_SUMMARY =
  'Sign in to your local MediKeep vault to load live SQLite patient records automatically (you can still paste text or scan a local lab/Rx image below).';

export type MediKeepAuthTransitionKind = 'logout' | 'account-switch' | 'unauthorized';

export interface ScopeChangeDetailLike {
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export interface DisconnectedDetailLike {
  readonly manual: boolean;
  readonly retained: boolean;
}

export interface CopilotPhiDomAdapter {
  abortActive(): void;
  clearOutput(): void;
  clearPrompt(): void;
  clearPatients(): void;
  setSummary(text: string): void;
  setNotice(message: string | null, isError?: boolean): void;
  closeDrawer(): void;
  renderContext(ctx: LiveHealthContext): void;
}

export interface CopilotPhiSessionController {
  getLatestContext(): LiveHealthContext | null;
  getActiveUserId(): number | null;
  getSelectedPatientId(): number | null;
  setSelectedPatientId(patientId: number | null): void;
  clearPhi(options?: {
    readonly closeDrawer?: boolean;
    readonly summaryMessage?: string;
    readonly clearPrompt?: boolean;
  }): void;
  applyLoadedContext(ctx: LiveHealthContext): void;
  handleContextError(error: unknown): void;
  handleShellScopeChange(detail: ScopeChangeDetailLike): void;
  handleShellRevoked(): void;
  handleShellDisconnected(detail: DisconnectedDetailLike): void;
  handleMediKeepAuthTransition(kind: MediKeepAuthTransitionKind): void;
}

/**
 * Determines whether a `<nimi-shell>` scope change must purge cached PHI from the Copilot.
 * Transient disconnects (`retained: true`) preserve in-progress user drafts;
 * sign-out, revocation, account switches, and non-retained transitions always clear PHI.
 */
export function shouldClearPhiOnScopeChange(detail: ScopeChangeDetailLike): boolean {
  if (!detail.retained) {
    return true;
  }
  return (
    detail.reason === 'signed-out'
    || detail.reason === 'revoked'
    || detail.reason === 'session-changed'
  );
}

/**
 * Classifies same-origin MediKeep auth/API fetches so the overlay clears stale PHI
 * immediately on vault logout, account switch, or HTTP 401 session invalidation.
 */
export function classifyMediKeepAuthFetch(
  input: RequestInfo | URL,
  responseStatus: number | undefined,
  pageOrigin: string,
): MediKeepAuthTransitionKind | null {
  let rawUrl = '';
  if (typeof input === 'string') {
    rawUrl = input;
  } else if (input instanceof URL) {
    rawUrl = input.href;
  } else if (typeof Request !== 'undefined' && input instanceof Request) {
    rawUrl = input.url;
  } else if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
    rawUrl = input.url;
  }
  if (!rawUrl) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl, pageOrigin);
  } catch {
    return null;
  }

  if (parsed.origin !== pageOrigin) {
    return null;
  }

  const pathname = parsed.pathname.replace(/\/+$/u, '').toLowerCase();
  if (pathname === '/api/v1/auth/logout') {
    return 'logout';
  }
  if (
    pathname === '/api/v1/auth/login'
    || pathname === '/api/v1/auth/two-factor/verify'
    || pathname === '/api/v1/auth/register'
    || pathname === '/api/v1/auth/change-password'
    || pathname.startsWith('/api/v1/auth/sso')
  ) {
    return 'account-switch';
  }
  if (
    responseStatus === 401
    && (pathname.startsWith('/api/') || pathname.startsWith('/_nimi_api/copilot'))
  ) {
    return 'unauthorized';
  }
  return null;
}

export function createCopilotPhiSessionController(
  adapter: CopilotPhiDomAdapter,
): CopilotPhiSessionController {
  let latestContext: LiveHealthContext | null = null;
  let activeUserId: number | null = null;
  let selectedPatientId: number | null = null;

  const clearPhi = (options?: {
    readonly closeDrawer?: boolean;
    readonly summaryMessage?: string;
    readonly clearPrompt?: boolean;
  }): void => {
    adapter.abortActive();
    latestContext = null;
    activeUserId = null;
    selectedPatientId = null;
    adapter.clearPatients();
    adapter.clearOutput();
    if (options?.clearPrompt !== false) {
      adapter.clearPrompt();
    }
    adapter.setNotice(null);
    adapter.setSummary(options?.summaryMessage ?? SIGNED_OUT_SUMMARY);
    if (options?.closeDrawer) {
      adapter.closeDrawer();
    }
  };

  return {
    getLatestContext: () => latestContext,
    getActiveUserId: () => activeUserId,
    getSelectedPatientId: () => selectedPatientId,
    setSelectedPatientId: (patientId: number | null) => {
      if (patientId !== selectedPatientId) {
        adapter.clearOutput();
      }
      selectedPatientId = patientId;
    },
    clearPhi,
    applyLoadedContext: (ctx: LiveHealthContext) => {
      if (!ctx.authenticated) {
        const hadAuthenticatedPhi = activeUserId !== null
          || latestContext?.authenticated === true
          || (latestContext?.snapshot !== null && latestContext?.snapshot !== undefined);
        if (hadAuthenticatedPhi) {
          clearPhi({
            closeDrawer: false,
            summaryMessage: SIGNED_OUT_SUMMARY,
            clearPrompt: true,
          });
        } else {
          activeUserId = null;
          selectedPatientId = null;
          adapter.clearPatients();
          adapter.setSummary(SIGNED_OUT_SUMMARY);
        }
        latestContext = ctx;
        adapter.renderContext(ctx);
        return;
      }

      const incomingUserId = typeof ctx.user_id === 'number' ? ctx.user_id : null;
      const accountSwitched = activeUserId !== null
        && incomingUserId !== null
        && incomingUserId !== activeUserId;
      const patientSwitched = selectedPatientId !== null
        && ctx.active_patient_id !== null
        && ctx.active_patient_id !== selectedPatientId;

      if (accountSwitched) {
        clearPhi({ closeDrawer: false, clearPrompt: true });
      } else if (patientSwitched) {
        adapter.clearOutput();
      }

      latestContext = ctx;
      activeUserId = incomingUserId;
      selectedPatientId = ctx.active_patient_id;
      adapter.renderContext(ctx);
    },
    handleContextError: (error: unknown) => {
      const message = error instanceof Error
        ? error.message
        : 'Unable to reach local MediKeep SQLite service.';
      clearPhi({ closeDrawer: false, summaryMessage: message, clearPrompt: true });
    },
    handleShellScopeChange: (detail: ScopeChangeDetailLike) => {
      if (shouldClearPhiOnScopeChange(detail)) {
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
      }
    },
    handleShellRevoked: () => {
      clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
    },
    handleShellDisconnected: (detail: DisconnectedDetailLike) => {
      if (!detail.retained) {
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
      }
    },
    handleMediKeepAuthTransition: (_kind: MediKeepAuthTransitionKind) => {
      clearPhi({
        closeDrawer: true,
        summaryMessage: SIGNED_OUT_SUMMARY,
        clearPrompt: true,
      });
    },
  };
}

export interface AuthFetchTargetWindow {
  fetch: typeof fetch;
  readonly location: { readonly origin: string };
}

const FETCH_OBSERVER_INSTALLED = Symbol.for('medikeep.nimi.fetchObserverInstalled');

export function installAuthFetchObserver(
  targetWindow: AuthFetchTargetWindow,
  onAuthTransition: (kind: MediKeepAuthTransitionKind) => void,
): void {
  const win = targetWindow as unknown as Record<PropertyKey, unknown>;
  if (win[FETCH_OBSERVER_INSTALLED] || typeof targetWindow.fetch !== 'function') {
    return;
  }
  win[FETCH_OBSERVER_INSTALLED] = true;

  const originalFetch = targetWindow.fetch.bind(targetWindow);
  targetWindow.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const pageOrigin = targetWindow.location.origin;
    const preKind = classifyMediKeepAuthFetch(input, undefined, pageOrigin);
    if (preKind === 'logout' || preKind === 'account-switch') {
      onAuthTransition(preKind);
    }
    try {
      const response = await originalFetch(input, init);
      const postKind = classifyMediKeepAuthFetch(input, response.status, pageOrigin);
      if (postKind) {
        onAuthTransition(postKind);
      }
      return response;
    } catch (error) {
      if (preKind === 'logout') {
        onAuthTransition('logout');
      }
      throw error;
    }
  };
}

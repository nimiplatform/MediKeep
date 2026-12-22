import type { NimiScopeChangeReason } from '@nimiplatform/app-shell';
import type { LiveHealthContext } from './health-copilot.js';

export const SIGNED_OUT_SUMMARY =
  'Sign in to your local MediKeep vault to load live SQLite patient records automatically (you can still paste text or scan a local lab/Rx image below).';

export type MediKeepAuthTransitionKind = 'logout' | 'account-switch' | 'unauthorized';

export interface ScopeChangeDetailLike {
  readonly scope?: unknown;
  readonly viewKey?: string | null;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export interface DisconnectedDetailLike {
  readonly manual: boolean;
  readonly retained: boolean;
}

export interface ShellSnapshotLike {
  readonly revoked?: boolean;
  readonly view?: { readonly viewKey?: string | null } | null;
}

export interface ShellEventTargetLike {
  readonly snapshot?: ShellSnapshotLike | null;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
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
  getAccountEpoch(): number;
  isCurrentEpoch(epoch: number): boolean;
  getActiveViewKey(): string | null;
  getLatestContext(): LiveHealthContext | null;
  getActiveUserId(): number | null;
  getSelectedPatientId(): number | null;
  setSelectedPatientId(patientId: number | null): void;
  clearPhi(options?: {
    readonly closeDrawer?: boolean;
    readonly summaryMessage?: string;
    readonly clearPrompt?: boolean;
  }): void;
  applyLoadedContext(ctx: LiveHealthContext, expectedEpoch?: number): boolean;
  handleContextError(error: unknown, expectedEpoch?: number): boolean;
  syncShellSnapshot(snapshot: ShellSnapshotLike | null | undefined): void;
  handleShellScopeChange(detail: ScopeChangeDetailLike): void;
  handleShellRevoked(): void;
  handleShellDisconnected(detail: DisconnectedDetailLike): void;
  handleMediKeepAuthTransition(kind: MediKeepAuthTransitionKind): void;
}

function normalizeViewKey(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Determines whether a `<nimi-shell>` scope change must purge cached PHI from the Copilot.
 * - `signed-out`, `revoked`, and `session-changed` ALWAYS purge PHI.
 * - `connected` purges PHI ONLY on a direct switch between two distinct non-null `viewKey`s
 *   (first-time connect with `retained: false` and same-view reconnect preserve drafts/vault context).
 * - `transient-disconnect` (`retained: true`, same `viewKey`) preserves in-progress drafts and local vault context.
 * - `manual-disconnect` aborts active AI work without treating it as revocation or purging MediKeep's vault.
 */
export function shouldClearPhiOnScopeChange(
  detail: ScopeChangeDetailLike,
  activeViewKey: string | null = null,
): boolean {
  if (
    detail.reason === 'signed-out'
    || detail.reason === 'revoked'
    || detail.reason === 'session-changed'
  ) {
    return true;
  }

  const nextViewKey = normalizeViewKey(detail.viewKey);

  if (detail.reason === 'connected') {
    return activeViewKey !== null && nextViewKey !== null && nextViewKey !== activeViewKey;
  }

  if (detail.reason === 'manual-disconnect') {
    return false;
  }

  if (detail.reason === 'transient-disconnect') {
    if (activeViewKey !== null && nextViewKey !== null && nextViewKey !== activeViewKey) {
      return true;
    }
    return !detail.retained;
  }

  return !detail.retained;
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
  let accountEpoch = 0;
  let activeViewKey: string | null = null;
  let revokedActive = false;
  let latestContext: LiveHealthContext | null = null;
  let activeUserId: number | null = null;
  let selectedPatientId: number | null = null;

  const clearPhi = (options?: {
    readonly closeDrawer?: boolean;
    readonly summaryMessage?: string;
    readonly clearPrompt?: boolean;
  }): void => {
    accountEpoch += 1;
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
    getAccountEpoch: () => accountEpoch,
    isCurrentEpoch: (epoch: number) => epoch === accountEpoch,
    getActiveViewKey: () => activeViewKey,
    getLatestContext: () => latestContext,
    getActiveUserId: () => activeUserId,
    getSelectedPatientId: () => selectedPatientId,
    setSelectedPatientId: (patientId: number | null) => {
      if (patientId !== selectedPatientId) {
        accountEpoch += 1;
        adapter.abortActive();
        adapter.clearOutput();
      }
      selectedPatientId = patientId;
    },
    clearPhi,
    applyLoadedContext: (ctx: LiveHealthContext, expectedEpoch?: number): boolean => {
      if (expectedEpoch !== undefined && expectedEpoch !== accountEpoch) {
        return false;
      }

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
        return true;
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
        accountEpoch += 1;
        adapter.abortActive();
        adapter.clearOutput();
      }

      latestContext = ctx;
      activeUserId = incomingUserId;
      selectedPatientId = ctx.active_patient_id;
      adapter.renderContext(ctx);
      return true;
    },
    handleContextError: (error: unknown, expectedEpoch?: number): boolean => {
      if (expectedEpoch !== undefined && expectedEpoch !== accountEpoch) {
        return false;
      }
      const message = error instanceof Error
        ? error.message
        : 'Unable to reach local MediKeep SQLite service.';
      clearPhi({ closeDrawer: false, summaryMessage: message, clearPrompt: true });
      return true;
    },
    syncShellSnapshot: (snapshot: ShellSnapshotLike | null | undefined): void => {
      if (!snapshot) {
        return;
      }
      if (snapshot.revoked === true) {
        if (!revokedActive) {
          revokedActive = true;
          activeViewKey = null;
          clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
        }
        return;
      }

      revokedActive = false;
      const nextViewKey = normalizeViewKey(snapshot.view?.viewKey);
      // NEVER treat `snapshot.view === null` without `snapshot.revoked === true` as revocation.
      if (nextViewKey === null) {
        return;
      }
      if (activeViewKey !== null && nextViewKey !== activeViewKey) {
        activeViewKey = nextViewKey;
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
        return;
      }
      activeViewKey = nextViewKey;
    },
    handleShellScopeChange: (detail: ScopeChangeDetailLike) => {
      const nextViewKey = normalizeViewKey(detail.viewKey);

      if (detail.reason === 'revoked') {
        revokedActive = true;
        activeViewKey = null;
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
        return;
      }

      if (detail.reason === 'signed-out') {
        revokedActive = false;
        activeViewKey = null;
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
        return;
      }

      if (detail.reason === 'session-changed') {
        revokedActive = false;
        activeViewKey = nextViewKey;
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
        return;
      }

      if (detail.reason === 'connected') {
        revokedActive = false;
        if (shouldClearPhiOnScopeChange(detail, activeViewKey)) {
          activeViewKey = nextViewKey;
          clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
          return;
        }
        if (nextViewKey !== null) {
          activeViewKey = nextViewKey;
        }
        return;
      }

      if (detail.reason === 'manual-disconnect') {
        revokedActive = false;
        adapter.abortActive();
        return;
      }

      if (detail.reason === 'transient-disconnect') {
        revokedActive = false;
        if (shouldClearPhiOnScopeChange(detail, activeViewKey)) {
          activeViewKey = nextViewKey;
          clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
          return;
        }
        if (nextViewKey !== null) {
          activeViewKey = nextViewKey;
        }
        adapter.abortActive();
        return;
      }

      if (shouldClearPhiOnScopeChange(detail, activeViewKey)) {
        activeViewKey = nextViewKey;
        clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
      }
    },
    handleShellRevoked: () => {
      revokedActive = true;
      activeViewKey = null;
      clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
    },
    handleShellDisconnected: (detail: DisconnectedDetailLike) => {
      if (detail.retained || detail.manual) {
        adapter.abortActive();
        return;
      }
      activeViewKey = null;
      clearPhi({ closeDrawer: true, summaryMessage: SIGNED_OUT_SUMMARY, clearPrompt: true });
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

/**
 * Binds App Shell 0.28.0 lifecycle events and late-mount snapshot inspection to the
 * MediKeep PHI session controller.
 * - Immediately enforces `snapshot.revoked === true` on late mount.
 * - Tracks stable `snapshot.view?.viewKey ?? null` (never ephemeral `scope.viewKey`).
 * - Never treats `snapshot.view === null` without revocation as revocation.
 */
export function attachCopilotPhiShellLifecycle(
  shell: ShellEventTargetLike | null,
  controller: CopilotPhiSessionController,
): () => void {
  if (!shell) {
    return () => undefined;
  }

  controller.syncShellSnapshot(shell.snapshot);

  const onReady = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly snapshot?: ShellSnapshotLike | null }>).detail;
    controller.syncShellSnapshot(detail?.snapshot ?? shell.snapshot);
  };
  const onStateChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly snapshot?: ShellSnapshotLike | null }>).detail;
    controller.syncShellSnapshot(detail?.snapshot ?? shell.snapshot);
  };
  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<ScopeChangeDetailLike>).detail;
    if (detail) {
      controller.handleShellScopeChange(detail);
    }
  };
  const onRevoked = (): void => {
    controller.handleShellRevoked();
  };
  const onDisconnected = (event: Event): void => {
    const detail = (event as CustomEvent<DisconnectedDetailLike>).detail;
    if (detail) {
      controller.handleShellDisconnected(detail);
    }
  };

  shell.addEventListener('nimi:ready', onReady);
  shell.addEventListener('nimi:state-change', onStateChange);
  shell.addEventListener('nimi:scope-change', onScopeChange);
  shell.addEventListener('nimi:revoked', onRevoked);
  shell.addEventListener('nimi:disconnected', onDisconnected);

  return () => {
    shell.removeEventListener('nimi:ready', onReady);
    shell.removeEventListener('nimi:state-change', onStateChange);
    shell.removeEventListener('nimi:scope-change', onScopeChange);
    shell.removeEventListener('nimi:revoked', onRevoked);
    shell.removeEventListener('nimi:disconnected', onDisconnected);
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

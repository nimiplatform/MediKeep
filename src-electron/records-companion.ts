import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import type { MediKeepReadyState } from './backend.js';

export type RecordsIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export interface RecordsBackendClient {
  waitForReady(): Promise<MediKeepReadyState>;
  apiRequest(
    pathname: string,
    search?: string,
    init?: {
      readonly method?: string;
      readonly body?: string;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    },
  ): Promise<Response>;
}

export type RecordsSessionCookieProvider = () => Promise<string | null> | string | null;

export const MEDIKEEP_RECORDS_INTEGRATION_ID = 'io.github.nimiplatform.medikeep.records.v1';

const ALLOWED_MEDICATION_STATUSES = new Set([
  'active',
  'inactive',
  'on_hold',
  'completed',
  'cancelled',
  'stopped',
]);

export const MEDIKEEP_RECORDS_OPERATIONS = [
  {
    name: 'records.get_summary',
    description: 'Read privacy-safe patient record counts, active conditions, allergies, and recent lab summary from the local MediKeep SQLite vault (never returns credentials, tokens, or raw secrets)',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        patient_id: { type: 'integer', minimum: 1 },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: 'records.list_medications',
    description: 'List privacy-safe medication entries (name, dosage, frequency, status, indication) from the local MediKeep SQLite vault',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        patient_id: { type: 'integer', minimum: 1 },
        status: {
          type: 'string',
          enum: ['active', 'inactive', 'on_hold', 'completed', 'cancelled', 'stopped'],
        },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

type RecordsOperationName = (typeof MEDIKEEP_RECORDS_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(MEDIKEEP_RECORDS_OPERATIONS.map((op) => op.name));

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('MEDIKEEP_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MEDIKEEP_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('MEDIKEEP_INVALID_INPUT');
    }
  }
}

function parseOptionalPositiveInt(value: unknown, max?: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('MEDIKEEP_INVALID_INPUT');
  }
  if (max !== undefined && value > max) {
    throw new Error('MEDIKEEP_INVALID_INPUT');
  }
  return value;
}

export class RecordsCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: RecordsIntegrationClient,
    private readonly backend: RecordsBackendClient,
    private readonly getSessionCookieHeader: RecordsSessionCookieProvider,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: MEDIKEEP_RECORDS_INTEGRATION_ID,
      displayName: 'MediKeep local medical records on this PC',
      operations: [...MEDIKEEP_RECORDS_OPERATIONS],
      skill: 'Read privacy-safe personal health record summaries and medication lists from the local MediKeep SQLite database. Never exposes credentials, tokens, or secrets. Home grants each operation individually.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  private async requireAuthenticatedCookieHeader(): Promise<string> {
    const rawCookie = await this.getSessionCookieHeader();
    const cookieHeader = typeof rawCookie === 'string' ? rawCookie.trim() : '';
    if (!cookieHeader) {
      throw new Error('MEDIKEEP_REQUEST_401');
    }
    return cookieHeader;
  }

  async executeOperation(
    operation: RecordsOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal.throwIfAborted();
    const cookieHeader = await this.requireAuthenticatedCookieHeader();
    signal.throwIfAborted();
    const input = parseJsonObjectInput(rawInputJson);
    await this.backend.waitForReady();

    switch (operation) {
      case 'records.get_summary': {
        assertOnlyAllowedKeys(input, ['patient_id']);
        const patientId = parseOptionalPositiveInt(input.patient_id);
        const params = new URLSearchParams();
        if (patientId !== undefined) {
          params.set('patient_id', String(patientId));
        }
        const search = params.toString() ? `?${params.toString()}` : '';
        const response = await this.backend.apiRequest('/_nimi_api/integration/summary', search, {
          method: 'GET',
          headers: { Cookie: cookieHeader },
          signal,
        });
        if (response.status === 401) {
          throw new Error('MEDIKEEP_REQUEST_401');
        }
        if (response.status === 403) {
          throw new Error('MEDIKEEP_REQUEST_403');
        }
        if (response.status === 404) {
          throw new Error('MEDIKEEP_PATIENT_NOT_FOUND');
        }
        if (response.status === 400) {
          throw new Error('MEDIKEEP_INVALID_INPUT');
        }
        if (!response.ok) {
          throw new Error(`MEDIKEEP_REQUEST_${response.status}`);
        }
        return (await response.json()) as Record<string, unknown>;
      }

      case 'records.list_medications': {
        assertOnlyAllowedKeys(input, ['patient_id', 'status', 'limit']);
        const patientId = parseOptionalPositiveInt(input.patient_id);
        const limit = parseOptionalPositiveInt(input.limit, 100);
        let status: string | undefined;
        if (input.status !== undefined) {
          if (typeof input.status !== 'string') {
            throw new Error('MEDIKEEP_INVALID_INPUT');
          }
          const normalized = input.status.trim().toLowerCase();
          if (!ALLOWED_MEDICATION_STATUSES.has(normalized)) {
            throw new Error('MEDIKEEP_INVALID_INPUT');
          }
          status = normalized;
        }

        const params = new URLSearchParams();
        if (patientId !== undefined) params.set('patient_id', String(patientId));
        if (status !== undefined) params.set('status', status);
        if (limit !== undefined) params.set('limit', String(limit));
        const search = params.toString() ? `?${params.toString()}` : '';

        const response = await this.backend.apiRequest('/_nimi_api/integration/medications', search, {
          method: 'GET',
          headers: { Cookie: cookieHeader },
          signal,
        });
        if (response.status === 401) {
          throw new Error('MEDIKEEP_REQUEST_401');
        }
        if (response.status === 403) {
          throw new Error('MEDIKEEP_REQUEST_403');
        }
        if (response.status === 404) {
          throw new Error('MEDIKEEP_PATIENT_NOT_FOUND');
        }
        if (response.status === 400) {
          throw new Error('MEDIKEEP_INVALID_INPUT');
        }
        if (!response.ok) {
          throw new Error(`MEDIKEEP_REQUEST_${response.status}`);
        }
        return (await response.json()) as Record<string, unknown>;
      }
    }
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (call.targetRef !== this.target || !call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
      throw new Error('MEDIKEEP_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(call.operation as RecordsOperationName, call.inputJson, signal);
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode = error instanceof Error && /^MEDIKEEP_[A-Z0-9_]+$/u.test(error.message)
          ? error.message
          : 'MEDIKEEP_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}

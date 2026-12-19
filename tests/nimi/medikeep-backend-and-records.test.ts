import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MediKeepBackend } from '../../src-electron/backend.js';
import {
  MEDIKEEP_RECORDS_INTEGRATION_ID,
  MEDIKEEP_RECORDS_OPERATIONS,
  RecordsCompanion,
  type RecordsIntegrationClient,
} from '../../src-electron/records-companion.js';
import {
  buildHealthCopilotMessages,
  formatDocumentOcrText,
  runMedicalDocumentOcr,
  type LiveHealthContext,
} from '../../src-nimi/health-copilot.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function extractSessionCookie(headers: Headers): string {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const first = raw.split(';', 1)[0]?.trim() || '';
    if (first.startsWith('medapp_session=')) {
      return first;
    }
  }
  const fallback = headers.get('set-cookie') || '';
  const match = fallback.match(/medapp_session=[^;]+/u);
  return match ? match[0] : '';
}

describe('Real Upstream MediKeep FastAPI + Alembic + SQLite + React/Mantine + RecordsCompanion', () => {
  let tempUserDataDir: string;
  let backend: MediKeepBackend;
  let readyPort: number;
  let dbPath: string;
  let patientId: number;
  let accessToken: string;
  let sessionCookie: string;

  beforeAll(async () => {
    tempUserDataDir = await mkdtemp(path.join(os.tmpdir(), 'medikeep-nimi-test-'));
    backend = new MediKeepBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      injectNimiOverlay: true,
    });
    const state = await backend.waitForReady();
    readyPort = state.port;
    dbPath = state.dbPath;
  });

  afterAll(async () => {
    if (backend) {
      await backend.stop();
    }
    if (tempUserDataDir) {
      await rm(tempUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('initializes SQLite with Alembic revision stamping, enforces host key, and serves real /health and built React UI', async () => {
    expect(existsSync(dbPath)).toBe(true);
    expect(path.basename(dbPath)).toBe('medikeep.db');

    // Unauthorized direct loopback call must be rejected with 403 Forbidden
    const unauthorized = await fetch(`http://127.0.0.1:${readyPort}/health`);
    expect(unauthorized.status).toBe(403);

    // Internal Nimi health reports real Python, SQLite, tables, and Alembic head revision
    const nimiHealthResp = await backend.apiRequest('/_nimi_api/health');
    expect(nimiHealthResp.status).toBe(200);
    const nimiHealth = (await nimiHealthResp.json()) as {
      ok: boolean;
      app: string;
      version: string;
      sqlite_version: string;
      alembic_revision: string | null;
      tables_count: number;
    };
    expect(nimiHealth.ok).toBe(true);
    expect(nimiHealth.app).toBe('MediKeep');
    expect(nimiHealth.sqlite_version).toMatch(/^3\./u);
    expect(nimiHealth.alembic_revision).toBeTruthy();
    expect(nimiHealth.tables_count).toBeGreaterThan(20);

    // Real upstream FastAPI /health route
    const healthResp = await backend.apiRequest('/health');
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as { status: string; app: string; version: string };
    expect(health.status).toBe('ok');
    expect(health.app).toBe('MediKeep');

    // Real built upstream React/Mantine/CornerstoneJS UI at / with injected Nimi overlay
    const rootResp = await backend.apiRequest('/');
    expect(rootResp.status).toBe(200);
    const html = await rootResp.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('/_nimi/nimi-overlay.js');
    expect(html).toContain('/_nimi/nimi-overlay.css');

    const assetMatch = html.match(/src="(\/assets\/[^"]+\.js)"/u);
    expect(assetMatch?.[1]).toBeTruthy();
    const assetResp = await backend.apiRequest(assetMatch![1]!);
    expect(assetResp.status).toBe(200);
    const assetCode = await assetResp.text();
    expect(assetCode.length).toBeGreaterThan(500);

    // Offline privacy guard: /api/v1/system/releases returns empty offline payload
    const releasesResp = await backend.apiRequest('/api/v1/system/releases');
    expect(releasesResp.status).toBe(200);
    const releasesJson = (await releasesResp.json()) as { releases: unknown[]; latest_version: null };
    expect(releasesJson.releases).toEqual([]);
    expect(releasesJson.latest_version).toBeNull();

    // Unauthenticated copilot context must fail closed (no patient data leaked)
    const anonContextResp = await backend.apiRequest('/_nimi_api/copilot/context');
    expect(anonContextResp.status).toBe(200);
    const anonContext = (await anonContextResp.json()) as { authenticated: boolean; snapshot: unknown };
    expect(anonContext.authenticated).toBe(false);
    expect(anonContext.snapshot).toBeNull();
  });

  it('registers & authenticates a user and creates real patient, medication, and condition records in SQLite', async () => {
    const regResp = await backend.apiRequest('/api/v1/auth/register', '', {
      method: 'POST',
      body: JSON.stringify({
        username: 'alexchen',
        email: 'alex.chen@example.com',
        full_name: 'Alex Chen',
        first_name: 'Alex',
        last_name: 'Chen',
        password: 'VaultPassword123',
      }),
    });
    expect(regResp.status).toBe(200);
    const regUser = (await regResp.json()) as { id: number; username: string };
    expect(regUser.username).toBe('alexchen');

    const loginForm = new URLSearchParams({
      username: 'alexchen',
      password: 'VaultPassword123',
    });
    const loginResp = await backend.apiRequest('/api/v1/auth/login', '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: loginForm,
    });
    expect(loginResp.status).toBe(200);
    sessionCookie = extractSessionCookie(loginResp.headers);
    expect(sessionCookie).toContain('medapp_session=');
    const loginJson = (await loginResp.json()) as { access_token: string; token_type: string };
    expect(loginJson.access_token).toBeTruthy();
    accessToken = loginJson.access_token;

    // Fetch auto-created self patient via real MediKeep endpoint using HttpOnly session cookie
    const patientResp = await backend.apiRequest('/api/v1/patients/me', '', {
      headers: { Cookie: sessionCookie },
    });
    expect(patientResp.status).toBe(200);
    const patientJson = (await patientResp.json()) as { id: number; first_name: string; last_name: string };
    expect(patientJson.id).toBeGreaterThan(0);
    expect(patientJson.first_name).toBe('Alex');
    expect(patientJson.last_name).toBe('Chen');
    patientId = patientJson.id;

    // Create a real medication through MediKeep FastAPI
    const medResp = await backend.apiRequest('/api/v1/medications/', '', {
      method: 'POST',
      headers: { Cookie: sessionCookie },
      body: JSON.stringify({
        patient_id: patientId,
        medication_name: 'Atorvastatin',
        medication_type: 'prescription',
        dosage: '20mg',
        frequency: 'Once daily at bedtime',
        route: 'oral',
        indication: 'LDL cholesterol management',
        status: 'active',
        effective_period_start: '2025-01-15',
      }),
    });
    expect(medResp.status).toBe(200);
    const medJson = (await medResp.json()) as { id: number; medication_name: string; status: string };
    expect(medJson.medication_name).toBe('Atorvastatin');
    expect(medJson.status).toBe('active');

    // Create a real condition through MediKeep FastAPI
    const condResp = await backend.apiRequest('/api/v1/conditions/', '', {
      method: 'POST',
      headers: { Cookie: sessionCookie },
      body: JSON.stringify({
        patient_id: patientId,
        condition_name: 'Hyperlipidemia',
        diagnosis: 'Primary hyperlipidemia',
        status: 'active',
        severity: 'mild',
        onset_date: '2024-11-10',
        icd10_code: 'E78.5',
      }),
    });
    expect(condResp.status).toBe(200);
    const condJson = (await condResp.json()) as { id: number; diagnosis: string };
    expect(condJson.diagnosis).toBe('Primary hyperlipidemia');

    // Authenticated copilot context reads live SQLite patient snapshot
    const ctxResp = await backend.apiRequest('/_nimi_api/copilot/context', '', {
      headers: { Cookie: sessionCookie },
    });
    expect(ctxResp.status).toBe(200);
    const ctx = (await ctxResp.json()) as LiveHealthContext;
    expect(ctx.authenticated).toBe(true);
    expect(ctx.active_patient_id).toBe(patientId);
    expect(ctx.snapshot?.medications.some((m) => m.medication_name === 'Atorvastatin')).toBe(true);
    expect(ctx.snapshot?.conditions.some((c) => c.diagnosis === 'Primary hyperlipidemia')).toBe(true);
  });

  it('persists SQLite records & JWT secret across a full Uvicorn stop/restart, serves live RecordsCompanion, and leaves 0 orphan python.exe', async () => {
    const firstPid = backend.getChildPid();
    expect(firstPid).toBeGreaterThan(0);

    // Stop first Uvicorn worker completely and confirm PID exited
    await backend.stop();
    expect(isPidAlive(firstPid!)).toBe(false);

    // Restart a brand-new MediKeepBackend against the same temp userData directory
    const restarted = new MediKeepBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      injectNimiOverlay: false,
    });
    backend = restarted;
    const state = await restarted.waitForReady();
    expect(state.dbPath).toBe(dbPath);
    expect(state.health.alembic_revision).toBeTruthy();

    // Existing JWT & session cookie remain valid after restart thanks to persisted .secret_key
    const [patientAfter, medsAfter, condsAfter] = await Promise.all([
      restarted.apiRequest('/api/v1/patients/me', '', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      restarted.apiRequest('/api/v1/medications/', '', {
        headers: { Cookie: sessionCookie },
      }),
      restarted.apiRequest('/api/v1/conditions/', '', {
        headers: { Cookie: sessionCookie },
      }),
    ]);
    expect(patientAfter.status).toBe(200);
    expect(medsAfter.status).toBe(200);
    expect(condsAfter.status).toBe(200);

    const persistedPatient = (await patientAfter.json()) as { id: number; first_name: string };
    expect(persistedPatient.id).toBe(patientId);
    expect(persistedPatient.first_name).toBe('Alex');

    const persistedMeds = (await medsAfter.json()) as Array<{ medication_name: string; dosage: string }>;
    expect(persistedMeds.some((m) => m.medication_name === 'Atorvastatin' && m.dosage === '20mg')).toBe(true);

    const persistedConds = (await condsAfter.json()) as Array<{ diagnosis: string }>;
    expect(persistedConds.some((c) => c.diagnosis === 'Primary hyperlipidemia')).toBe(true);

    // Exercise RecordsCompanion directly & through full integration.provide serve() loop
    const mockIntegration: RecordsIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const directCompanion = new RecordsCompanion(mockIntegration, restarted);
    const signal = new AbortController().signal;

    const summary = (await directCompanion.executeOperation('records.get_summary', '{}', signal)) as {
      patient_count: number;
      totals: { medications: number; active_medications: number; conditions: number };
      patients: Array<{ patient_id: number; display_name: string; active_conditions: Array<{ diagnosis: string }> }>;
    };
    expect(summary.patient_count).toBeGreaterThanOrEqual(1);
    expect(summary.totals.active_medications).toBeGreaterThanOrEqual(1);
    expect(summary.patients.some((p) => p.patient_id === patientId && p.display_name === 'Alex Chen')).toBe(true);
    // Strict privacy check: never leak credentials, tokens, email, or password hashes
    const summaryText = JSON.stringify(summary);
    expect(summaryText).not.toContain('password');
    expect(summaryText).not.toContain('alex.chen@example.com');
    expect(summaryText).not.toContain(accessToken);

    const medsResult = (await directCompanion.executeOperation(
      'records.list_medications',
      JSON.stringify({ patient_id: patientId, status: 'active', limit: 20 }),
      signal,
    )) as { count: number; medications: Array<{ medication_name: string; dosage: string }> };
    expect(medsResult.count).toBe(1);
    expect(medsResult.medications[0]?.medication_name).toBe('Atorvastatin');
    expect(medsResult.medications[0]?.dosage).toBe('20mg');

    // Fail-closed validation checks
    await expect(
      directCompanion.executeOperation('records.get_summary', JSON.stringify({ unknown_key: true }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');
    await expect(
      directCompanion.executeOperation('records.get_summary', JSON.stringify({ patient_id: 999999 }), signal),
    ).rejects.toThrow('MEDIKEEP_PATIENT_NOT_FOUND');
    await expect(
      directCompanion.executeOperation('records.list_medications', JSON.stringify({ status: 'bogus' }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');
    await expect(
      directCompanion.executeOperation('records.list_medications', JSON.stringify({ limit: 500 }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');

    // Full serve() registration / poll / complete / unregister proof
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target:medikeep-records-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    let resolveCompleted!: () => void;
    const completedPromise = new Promise<void>((resolve) => {
      resolveCompleted = resolve;
    });
    const completeProvider = vi.fn().mockImplementation(async () => {
      resolveCompleted();
      return {};
    });
    let pollCount = 0;

    const liveIntegration: RecordsIntegrationClient = {
      registerProvider,
      unregisterProvider,
      completeProvider,
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'records-call-1',
                targetRef: 'target:medikeep-records-1',
                consumerRef: 'consumer:wellness-app',
                operation: 'records.list_medications',
                inputJson: JSON.stringify({ status: 'active' }),
              },
            ],
            canceledCallIds: [],
          };
        }
        await completedPromise;
        servedCompanion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };

    const servedCompanion = new RecordsCompanion(liveIntegration, restarted);
    await servedCompanion.serve();

    expect(registerProvider).toHaveBeenCalledTimes(1);
    expect(registerProvider.mock.calls[0]?.[0]?.integrationId).toBe(MEDIKEEP_RECORDS_INTEGRATION_ID);
    expect(MEDIKEEP_RECORDS_OPERATIONS.every((op) => op.retryPolicy === 'none' && op.supportsCancel === false)).toBe(true);
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'records-call-1',
        errorCode: '',
      }),
    );
    const callPayload = JSON.parse(completeProvider.mock.calls[0]?.[0]?.resultJson ?? '{}') as {
      count: number;
      medications: Array<{ medication_name: string }>;
    };
    expect(callPayload.count).toBe(1);
    expect(callPayload.medications[0]?.medication_name).toBe('Atorvastatin');
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target:medikeep-records-1' });

    const secondPid = restarted.getChildPid();
    expect(secondPid).toBeGreaterThan(0);
    await restarted.stop();
    expect(isPidAlive(secondPid!)).toBe(false);
  });
});

describe('On-Device Health Records Copilot & Optional Lab/Rx OCR Helpers', () => {
  const sampleContext: LiveHealthContext = {
    authenticated: true,
    app_version: '0.76.1',
    active_patient_id: 1,
    patients: [{ id: 1, display_name: 'Alex Chen', is_self_record: true, birth_date: '1988-05-12' }],
    snapshot: {
      patient: { id: 1, display_name: 'Alex Chen', birth_date: '1988-05-12', gender: 'OTHER', blood_type: 'O+' },
      counts: {
        medications: 1,
        active_medications: 1,
        conditions: 1,
        active_conditions: 1,
        allergies: 1,
        lab_results: 1,
        vitals: 1,
        immunizations: 0,
        encounters: 0,
      },
      medications: [
        {
          id: 10,
          medication_name: 'Atorvastatin',
          alternative_name: null,
          medication_type: 'prescription',
          dosage: '20mg',
          frequency: 'Daily',
          route: 'oral',
          indication: 'LDL cholesterol',
          status: 'active',
          effective_period_start: '2025-01-15',
          effective_period_end: null,
          tags: [],
        },
      ],
      conditions: [
        {
          id: 20,
          condition_name: 'Hyperlipidemia',
          diagnosis: 'Primary hyperlipidemia',
          status: 'active',
          severity: 'mild',
          onset_date: '2024-11-10',
          end_date: null,
          icd10_code: 'E78.5',
        },
      ],
      allergies: [
        {
          id: 30,
          allergen: 'Penicillin',
          reaction: 'Rash',
          severity: 'moderate',
          status: 'active',
          onset_date: null,
        },
      ],
      lab_results: [
        {
          id: 40,
          test_name: 'Lipid Panel',
          test_code: '24331-1',
          test_category: 'blood work',
          status: 'completed',
          labs_result: 'borderline',
          ordered_date: '2026-02-01',
          completed_date: '2026-02-02',
          value: null,
          unit: null,
          ref_range_min: null,
          ref_range_max: null,
          ref_range_text: null,
          components: [
            {
              test_name: 'LDL Cholesterol',
              abbreviation: 'LDL',
              value: 138,
              unit: 'mg/dL',
              qualitative_value: null,
              textual_value: null,
              ref_range_min: 0,
              ref_range_max: 100,
              ref_range_text: '< 100 mg/dL',
              status: 'high',
              category: 'lipids',
            },
          ],
        },
      ],
      vitals: [
        {
          id: 50,
          recorded_date: '2026-02-02T09:00:00',
          systolic_bp: 122,
          diastolic_bp: 78,
          heart_rate: 68,
          temperature: null,
          weight: null,
          oxygen_saturation: 99,
          blood_glucose: null,
          a1c: 5.5,
          bmi: null,
        },
      ],
      encounters: [],
    },
  };

  it('grounds Health Records Copilot prompts in live SQLite records with non-medical-advice guardrails', () => {
    const labMessages = buildHealthCopilotMessages('labs', 'Explain my LDL result.', sampleContext);
    expect(labMessages[0]?.text).toContain('NEVER diagnose medical conditions');
    expect(labMessages[0]?.text).toContain('LDL Cholesterol: 138 mg/dL');
    expect(labMessages[0]?.text).toContain('Atorvastatin');

    const visitMessages = buildHealthCopilotMessages('visit-prep', '', sampleContext);
    expect(visitMessages[0]?.text).toContain('Penicillin');
    expect(visitMessages[0]?.text).toContain('Primary hyperlipidemia');
    expect(visitMessages[0]?.text).toContain('BP 122/78 mmHg');
  });

  it('uploads lab/Rx image artifact, submits optional local document-ocr job on slot "ocr", and formats ordered text', async () => {
    const uploadStream = vi.fn().mockResolvedValue({
      artifactId: 'art-lab-99',
      sizeBytes: 16,
      mimeType: 'image/png',
    });
    const submit = vi.fn().mockResolvedValue({
      job: { jobId: 'job-ocr-99', scenarioType: 'document-ocr', status: 'submitted' },
    });
    const subscribe = vi.fn().mockResolvedValue({
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        yield { eventType: 'running', sequence: '1' };
        yield { eventType: 'completed', sequence: '2' };
      },
    });
    const get = vi.fn().mockResolvedValue({
      job: { jobId: 'job-ocr-99', scenarioType: 'document-ocr', status: 'completed' },
      documentOcr: {
        words: [
          { text: 'mg/dL', blockIndex: 0, lineIndex: 1, box: { x1: 90, y1: 40, x2: 140, y2: 55 } },
          { text: 'LIPID', blockIndex: 0, lineIndex: 0, box: { x1: 10, y1: 10, x2: 50, y2: 25 } },
          { text: 'LDL 138', blockIndex: 0, lineIndex: 1, box: { x1: 10, y1: 40, x2: 75, y2: 55 } },
          { text: 'PANEL', blockIndex: 0, lineIndex: 0, box: { x1: 60, y1: 10, x2: 110, y2: 25 } },
        ],
      },
    });

    const mockRequireRuntime = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: {
            artifacts: { uploadStream },
            scenarioJobs: { submit, subscribe, get, cancel: vi.fn() },
          },
        },
      },
    });

    const result = await runMedicalDocumentOcr({
      fileBytes: new Uint8Array([137, 80, 78, 71]),
      mimeType: 'image/png',
      requireRuntime: mockRequireRuntime as never,
    });

    expect(mockRequireRuntime).toHaveBeenCalledWith({
      feature: 'Lab & Prescription OCR Extractor',
      action: 'ai',
      slotId: 'ocr',
    });
    expect(submit).toHaveBeenCalledWith(
      { type: 'document-ocr', imageArtifactId: 'art-lab-99', languages: ['en', 'zh'] },
      { selection: { slotId: 'ocr' } },
    );
    expect(result).toEqual({
      status: 'completed',
      text: 'LIPID PANEL\nLDL 138 mg/dL',
    });
    expect(formatDocumentOcrText(undefined)).toBe('');
  });
});

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ensureMediKeepRuntimePrepared,
  resolveStagedRuntimePaths,
  verifyPortablePythonRuntime,
} from '../../scripts/prepare-medikeep-runtime.mjs';
import {
  buildMediKeepChildEnv,
  isMediKeepIntegrationApiPath,
  MEDIKEEP_PRODUCTION_CORS_ORIGIN,
  MediKeepBackend,
  resolveMediKeepCorsAllowedOrigins,
  resolveMediKeepPythonPath,
  resolveMediKeepServerScriptPath,
} from '../../src-electron/backend.js';
import {
  MEDIKEEP_RECORDS_INTEGRATION_ID,
  MEDIKEEP_RECORDS_OPERATIONS,
  RecordsCompanion,
  type RecordsIntegrationClient,
} from '../../src-electron/records-companion.js';
import {
  buildHealthCopilotMessages,
  formatDocumentOcrText,
  MediKeepContextHttpError,
  runMedicalDocumentOcr,
  type LiveHealthContext,
} from '../../src-nimi/health-copilot.js';
import {
  attachCopilotPhiShellLifecycle,
  classifyMediKeepAuthFetch,
  createCopilotPhiSessionController,
  installAuthFetchObserver,
  shouldClearPhiOnScopeChange,
  SIGNED_OUT_SUMMARY,
  type CopilotPhiDomAdapter,
  type ShellEventTargetLike,
  type ShellSnapshotLike,
} from '../../src-nimi/phi-session.js';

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

function setSyntheticUserMustChangePassword(
  pythonExe: string,
  dbPath: string,
  username: string,
  mustChange: boolean,
): void {
  const script = [
    'import sqlite3, sys',
    'conn = sqlite3.connect(sys.argv[1])',
    'conn.execute("UPDATE users SET must_change_password = ? WHERE username = ?", (int(sys.argv[3]), sys.argv[2]))',
    'conn.commit()',
    'conn.close()',
  ].join('\n');
  const res = spawnSync(
    pythonExe,
    ['-I', '-B', '-X', 'utf8', '-c', script, dbPath, username, mustChange ? '1' : '0'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`Failed to update synthetic user must_change_password: ${res.stderr}`);
  }
}

describe('Portable Python runtime gate, relocation smoke test & process boundaries', () => {
  beforeAll(async () => {
    if (!existsSync(resolveStagedRuntimePaths(appRoot).pythonExe)) {
      await ensureMediKeepRuntimePrepared();
    }
  }, 300_000);

  it('passes portable Python runtime gate, same-volume atomic relocation smoke test, scrubbed env, and loopback server guards', async () => {
    const { pythonDir, pythonExe } = resolveStagedRuntimePaths(appRoot);
    const localNimiDir = path.join(appRoot, '.nimi', 'local');
    const relocatedParent = await mkdtemp(path.join(localNimiDir, 'relocate-test-'));
    const relocatedPythonDir = path.join(relocatedParent, 'moved-python');
    const tempBoundaryDir = await mkdtemp(path.join(os.tmpdir(), 'medikeep-boundary-test-'));
    const boundaryDbPath = path.join(tempBoundaryDir, 'boundary.db');

    // Same-volume atomic rename proves genuine relocatability without cross-volume file copy overhead
    try {
      await rename(pythonDir, relocatedPythonDir);
      const relocatedReport = verifyPortablePythonRuntime(relocatedPythonDir, { projectRoot: appRoot });
      expect(relocatedReport.ok).toBe(true);
      expect(relocatedReport.python).toBe('3.12.16');
      expect(relocatedReport.app_title).toBe('MediKeep');
      expect(relocatedReport.tables_count).toBeGreaterThan(20);
      const resolvedFastapiFile = path.resolve(relocatedReport.fastapi_file).toLowerCase();
      expect(resolvedFastapiFile.startsWith(path.resolve(relocatedPythonDir).toLowerCase())).toBe(true);
      expect(resolvedFastapiFile.startsWith(path.resolve(pythonDir).toLowerCase())).toBe(false);

      // Loopback and host-key startup boundaries on medikeep_nimi_server.py using relocated interpreter
      const serverScript = resolveMediKeepServerScriptPath(appRoot, false);
      const scrubbedEnv = {
        PATH: '',
        ...(process.platform === 'win32' && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
      };
      const nonLoopback = spawnSync(
        relocatedReport.pythonExe,
        [
          '-I',
          '-B',
          '-X',
          'utf8',
          serverScript,
          '--host',
          '0.0.0.0',
          '--port',
          '0',
          '--project-root',
          appRoot,
          '--database-path',
          boundaryDbPath,
          '--static-dir',
          path.join(appRoot, 'frontend', 'build'),
        ],
        { env: { ...scrubbedEnv, MEDIKEEP_NIMI_HOST_KEY: 'test-key' }, encoding: 'utf8', windowsHide: true },
      );
      expect(nonLoopback.status).toBe(2);
      expect(nonLoopback.stderr).toMatch(/non-loopback/iu);

      const missingKey = spawnSync(
        relocatedReport.pythonExe,
        [
          '-I',
          '-B',
          '-X',
          'utf8',
          serverScript,
          '--host',
          '127.0.0.1',
          '--port',
          '0',
          '--project-root',
          appRoot,
          '--database-path',
          boundaryDbPath,
          '--static-dir',
          path.join(appRoot, 'frontend', 'build'),
        ],
        { env: scrubbedEnv, encoding: 'utf8', windowsHide: true },
      );
      expect(missingKey.status).toBe(2);
      expect(missingKey.stderr).toMatch(/MEDIKEEP_NIMI_HOST_KEY/u);
    } finally {
      if (!existsSync(pythonDir) && existsSync(relocatedPythonDir)) {
        await rename(relocatedPythonDir, pythonDir);
      }
      await rm(relocatedParent, { recursive: true, force: true }).catch(() => undefined);
      await rm(tempBoundaryDir, { recursive: true, force: true }).catch(() => undefined);
    }

    expect(existsSync(pythonExe)).toBe(true);

    // Packaged resolveMediKeepPythonPath must fail closed and ignore ambient MEDIKEEP_PYTHON_RUNTIME_BIN
    const prevEnvBin = process.env.MEDIKEEP_PYTHON_RUNTIME_BIN;
    const prevResourcesPath = (process as { resourcesPath?: string }).resourcesPath;
    try {
      process.env.MEDIKEEP_PYTHON_RUNTIME_BIN = pythonExe;
      Object.defineProperty(process, 'resourcesPath', {
        value: path.join(os.tmpdir(), 'medikeep-nonexistent-resources'),
        configurable: true,
      });
      expect(() => resolveMediKeepPythonPath(appRoot, true, pythonExe)).toThrow(
        /Packaged portable MediKeep Python runtime not found/u,
      );
    } finally {
      if (prevEnvBin === undefined) delete process.env.MEDIKEEP_PYTHON_RUNTIME_BIN;
      else process.env.MEDIKEEP_PYTHON_RUNTIME_BIN = prevEnvBin;
      if (prevResourcesPath === undefined) {
        delete (process as { resourcesPath?: string }).resourcesPath;
      } else {
        Object.defineProperty(process, 'resourcesPath', {
          value: prevResourcesPath,
          configurable: true,
        });
      }
    }

    // Scrubbed child env must drop all PYTHON* / VIRTUAL_ENV vars and dev origins in production
    const childEnv = buildMediKeepChildEnv({
      packaged: true,
      developmentOrigin: 'http://127.0.0.1:4436',
      dbPath: boundaryDbPath,
      secretKey: 'synthetic-secret-key-0123456789abcdef',
      uploadsDir: tempBoundaryDir,
      backupsDir: tempBoundaryDir,
      trashDir: tempBoundaryDir,
      logsDir: tempBoundaryDir,
      staticDir: path.join(appRoot, 'frontend', 'build'),
      hostKey: 'synthetic-host-key',
      injectNimiOverlay: true,
      baseEnv: {
        ...process.env,
        PYTHONHOME: '/should-be-scrubbed',
        PYTHONPATH: '/should-be-scrubbed',
        PYTHONSTARTUP: '/should-be-scrubbed',
        VIRTUAL_ENV: '/should-be-scrubbed',
      },
    });
    expect(childEnv.PATH).toBe('');
    expect(childEnv.CORS_ALLOWED_ORIGINS).toBe(MEDIKEEP_PRODUCTION_CORS_ORIGIN);
    expect(Object.keys(childEnv).filter((k) => k.toUpperCase().startsWith('PYTHON'))).toEqual([]);
    expect(childEnv.VIRTUAL_ENV).toBeUndefined();
  });
});

describe('Real Upstream MediKeep FastAPI + Alembic + SQLite + React/Mantine + RecordsCompanion', () => {
  let tempUserDataDir: string;
  let backend: MediKeepBackend;
  let readyPort: number;
  let dbPath: string;
  let pythonExe: string;

  // Synthetic user A (primary owner)
  let patientAId: number;
  let accessTokenA: string;
  let sessionCookieA: string;

  // Synthetic user B (separate account for cross-patient/session_version/must_change_password tests)
  let patientBId: number;
  let sessionCookieB: string;

  beforeAll(async () => {
    if (!existsSync(resolveStagedRuntimePaths(appRoot).pythonExe)) {
      await ensureMediKeepRuntimePrepared();
    }
    pythonExe = resolveStagedRuntimePaths(appRoot).pythonExe;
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
  }, 300_000);

  afterAll(async () => {
    if (backend) {
      await backend.stop();
    }
    if (tempUserDataDir) {
      await rm(tempUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces production CORS allowlist rejecting http://127.0.0.1:4436', async () => {
    expect(resolveMediKeepCorsAllowedOrigins(true)).toBe('https://medikeep.invalid');
    expect(resolveMediKeepCorsAllowedOrigins(true, 'http://127.0.0.1:4436')).toBe('https://medikeep.invalid');
    expect(resolveMediKeepCorsAllowedOrigins(false)).toBe('https://medikeep.invalid');
    expect(resolveMediKeepCorsAllowedOrigins(false, 'http://127.0.0.1:4436')).toBe(
      'https://medikeep.invalid,http://127.0.0.1:4436',
    );

    // Live FastAPI CORS preflight from dev origin 127.0.0.1:4436 must be rejected
    const devPreflight = await backend.apiRequest('/health', '', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:4436',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(devPreflight.status).toBe(400);
    expect(devPreflight.headers.get('access-control-allow-origin')).toBeNull();

    const devGet = await backend.apiRequest('/health', '', {
      method: 'GET',
      headers: { Origin: 'http://127.0.0.1:4436' },
    });
    expect(devGet.status).toBe(200);
    expect(devGet.headers.get('access-control-allow-origin')).toBeNull();

    // Production origin https://medikeep.invalid is allowed
    const prodGet = await backend.apiRequest('/health', '', {
      method: 'GET',
      headers: { Origin: 'https://medikeep.invalid' },
    });
    expect(prodGet.status).toBe(200);
    expect(prodGet.headers.get('access-control-allow-origin')).toBe('https://medikeep.invalid');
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

  it('registers two synthetic users, enforces integration proxy blocking (403) and full PHI authorization (401/403/session_version/must_change_password)', async () => {
    // --- Register & log in synthetic User A ---
    const regAResp = await backend.apiRequest('/api/v1/auth/register', '', {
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
    expect(regAResp.status).toBe(200);

    const loginAResp = await backend.apiRequest('/api/v1/auth/login', '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'alexchen', password: 'VaultPassword123' }),
    });
    expect(loginAResp.status).toBe(200);
    sessionCookieA = extractSessionCookie(loginAResp.headers);
    expect(sessionCookieA).toContain('medapp_session=');
    const loginAJson = (await loginAResp.json()) as { access_token: string };
    accessTokenA = loginAJson.access_token;

    const patientAResp = await backend.apiRequest('/api/v1/patients/me', '', {
      headers: { Cookie: sessionCookieA },
    });
    expect(patientAResp.status).toBe(200);
    const patientAJson = (await patientAResp.json()) as { id: number; first_name: string; last_name: string };
    patientAId = patientAJson.id;

    // Create synthetic medication & condition for User A
    const medAResp = await backend.apiRequest('/api/v1/medications/', '', {
      method: 'POST',
      headers: { Cookie: sessionCookieA },
      body: JSON.stringify({
        patient_id: patientAId,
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
    expect(medAResp.status).toBe(200);

    const condAResp = await backend.apiRequest('/api/v1/conditions/', '', {
      method: 'POST',
      headers: { Cookie: sessionCookieA },
      body: JSON.stringify({
        patient_id: patientAId,
        condition_name: 'Hyperlipidemia',
        diagnosis: 'Primary hyperlipidemia',
        status: 'active',
        severity: 'mild',
        onset_date: '2024-11-10',
        icd10_code: 'E78.5',
      }),
    });
    expect(condAResp.status).toBe(200);

    // --- Register & log in synthetic User B ---
    const regBResp = await backend.apiRequest('/api/v1/auth/register', '', {
      method: 'POST',
      body: JSON.stringify({
        username: 'jordanlee',
        email: 'jordan.lee@example.com',
        full_name: 'Jordan Lee',
        first_name: 'Jordan',
        last_name: 'Lee',
        password: 'OtherPassword456',
      }),
    });
    expect(regBResp.status).toBe(200);

    const loginBResp = await backend.apiRequest('/api/v1/auth/login', '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'jordanlee', password: 'OtherPassword456' }),
    });
    expect(loginBResp.status).toBe(200);
    sessionCookieB = extractSessionCookie(loginBResp.headers);
    expect(sessionCookieB).toContain('medapp_session=');

    const patientBResp = await backend.apiRequest('/api/v1/patients/me', '', {
      headers: { Cookie: sessionCookieB },
    });
    expect(patientBResp.status).toBe(200);
    patientBId = ((await patientBResp.json()) as { id: number }).id;
    expect(patientBId).not.toBe(patientAId);

    // Create synthetic medication for User B
    const medBResp = await backend.apiRequest('/api/v1/medications/', '', {
      method: 'POST',
      headers: { Cookie: sessionCookieB },
      body: JSON.stringify({
        patient_id: patientBId,
        medication_name: 'Lisinopril',
        medication_type: 'prescription',
        dosage: '10mg',
        frequency: 'Once daily',
        route: 'oral',
        indication: 'Blood pressure support',
        status: 'active',
        effective_period_start: '2025-02-01',
      }),
    });
    expect(medBResp.status).toBe(200);

    // 1. Renderer proxy path MUST block /_nimi_api/integration/* with 403 even with valid session cookie
    expect(isMediKeepIntegrationApiPath('/_nimi_api/integration/summary')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/integration/medications')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/copilot/../integration/summary')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/integration%2fsummary')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/copilot/../integration/%E0%A4%A')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/copilot/%2e%2e/integration/%E0%A4%A')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/integration%2fsummary%E0%A4%A')).toBe(true);
    expect(isMediKeepIntegrationApiPath('/_nimi_api/copilot/context')).toBe(false);

    for (const blockedPath of [
      '/_nimi_api/integration/summary',
      '/_nimi_api/integration/medications',
      '/_nimi_api/copilot/../integration/summary',
      '/_nimi_api/integration%2fsummary',
      '/_nimi_api/copilot/../integration/%E0%A4%A',
      '/_nimi_api/copilot/%2e%2e/integration/%E0%A4%A',
      '/_nimi_api/integration%2fsummary%E0%A4%A',
    ]) {
      const proxyBlocked = await backend.proxyRequest(
        blockedPath,
        '',
        new Request(`https://medikeep.invalid${blockedPath}`),
        'https://medikeep.invalid',
        sessionCookieA,
      );
      expect(proxyBlocked.status).toBe(403);
    }

    // 2. Unauthenticated /_nimi_api/integration/{summary,medications} MUST return 401 and leak zero PHI
    const [unauthSummary, unauthMeds] = await Promise.all([
      backend.apiRequest('/_nimi_api/integration/summary'),
      backend.apiRequest('/_nimi_api/integration/medications'),
    ]);
    expect(unauthSummary.status).toBe(401);
    expect(unauthMeds.status).toBe(401);
    const unauthText = `${await unauthSummary.text()} ${await unauthMeds.text()}`;
    expect(unauthText).not.toContain('Atorvastatin');
    expect(unauthText).not.toContain('Lisinopril');
    expect(unauthText).not.toContain('Alex');
    expect(unauthText).not.toContain('Jordan');

    // 3. Wrong-patient access MUST return 403 (PatientAccessService enforcement)
    const [wrongSummary, wrongMeds] = await Promise.all([
      backend.apiRequest('/_nimi_api/integration/summary', `?patient_id=${patientBId}`, {
        headers: { Cookie: sessionCookieA },
      }),
      backend.apiRequest('/_nimi_api/integration/medications', `?patient_id=${patientBId}`, {
        headers: { Cookie: sessionCookieA },
      }),
    ]);
    expect(wrongSummary.status).toBe(403);
    expect(wrongMeds.status).toBe(403);

    // 4. Authorized synthetic patient succeeds and is strictly scoped (User A never sees User B)
    const [okSummaryResp, okMedsResp] = await Promise.all([
      backend.apiRequest('/_nimi_api/integration/summary', '', {
        headers: { Cookie: sessionCookieA },
      }),
      backend.apiRequest('/_nimi_api/integration/medications', '', {
        headers: { Cookie: sessionCookieA },
      }),
    ]);
    expect(okSummaryResp.status).toBe(200);
    expect(okMedsResp.status).toBe(200);
    const okSummary = (await okSummaryResp.json()) as {
      patient_count: number;
      patients: Array<{ patient_id: number; display_name: string }>;
    };
    expect(okSummary.patient_count).toBe(1);
    expect(okSummary.patients[0]?.patient_id).toBe(patientAId);
    expect(JSON.stringify(okSummary)).not.toContain('Jordan');

    const okMeds = (await okMedsResp.json()) as {
      count: number;
      medications: Array<{ medication_name: string; patient_id: number }>;
    };
    expect(okMeds.count).toBe(1);
    expect(okMeds.medications[0]?.medication_name).toBe('Atorvastatin');
    expect(okMeds.medications[0]?.patient_id).toBe(patientAId);

    // 5. Stale session_version MUST be rejected (401 on integration endpoints, unauthenticated on copilot)
    const staleCookieB = sessionCookieB;
    const changePwResp = await backend.apiRequest('/api/v1/auth/change-password', '', {
      method: 'POST',
      headers: { Cookie: staleCookieB },
      body: JSON.stringify({
        currentPassword: 'OtherPassword456',
        newPassword: 'RotatedPassword789',
        revokeMcpTokens: true,
      }),
    });
    expect(changePwResp.status).toBe(200);
    const freshCookieB = extractSessionCookie(changePwResp.headers);
    expect(freshCookieB).toContain('medapp_session=');
    sessionCookieB = freshCookieB;

    const [staleSummary, staleMeds, staleCopilot] = await Promise.all([
      backend.apiRequest('/_nimi_api/integration/summary', '', { headers: { Cookie: staleCookieB } }),
      backend.apiRequest('/_nimi_api/integration/medications', '', { headers: { Cookie: staleCookieB } }),
      backend.apiRequest('/_nimi_api/copilot/context', '', { headers: { Cookie: staleCookieB } }),
    ]);
    expect(staleSummary.status).toBe(401);
    expect(staleMeds.status).toBe(401);
    expect(staleCopilot.status).toBe(200);
    const staleCopilotJson = (await staleCopilot.json()) as { authenticated: boolean; snapshot: unknown };
    expect(staleCopilotJson.authenticated).toBe(false);
    expect(staleCopilotJson.snapshot).toBeNull();

    // Fresh cookie after password change succeeds for User B
    const freshSummaryB = await backend.apiRequest('/_nimi_api/integration/summary', '', {
      headers: { Cookie: freshCookieB },
    });
    expect(freshSummaryB.status).toBe(200);

    // 6. must_change_password user MUST be rejected with 403 on integration AND copilot endpoints
    setSyntheticUserMustChangePassword(pythonExe, dbPath, 'jordanlee', true);
    try {
      const [forcedSummary, forcedMeds, forcedCopilot] = await Promise.all([
        backend.apiRequest('/_nimi_api/integration/summary', '', { headers: { Cookie: freshCookieB } }),
        backend.apiRequest('/_nimi_api/integration/medications', '', { headers: { Cookie: freshCookieB } }),
        backend.apiRequest('/_nimi_api/copilot/context', '', { headers: { Cookie: freshCookieB } }),
      ]);
      expect(forcedSummary.status).toBe(403);
      expect(forcedMeds.status).toBe(403);
      expect(forcedCopilot.status).toBe(403);
      const forcedBody = `${await forcedSummary.text()} ${await forcedMeds.text()} ${await forcedCopilot.text()}`;
      expect(forcedBody).not.toContain('Lisinopril');
      expect(forcedBody).not.toContain('Jordan Lee');
    } finally {
      setSyntheticUserMustChangePassword(pythonExe, dbPath, 'jordanlee', false);
    }

    // Authenticated copilot context reads live SQLite patient snapshot for User A
    const ctxResp = await backend.apiRequest('/_nimi_api/copilot/context', '', {
      headers: { Cookie: sessionCookieA },
    });
    expect(ctxResp.status).toBe(200);
    const ctx = (await ctxResp.json()) as LiveHealthContext;
    expect(ctx.authenticated).toBe(true);
    expect(ctx.user_id).toBeGreaterThan(0);
    expect(ctx.active_patient_id).toBe(patientAId);
    expect(ctx.snapshot?.medications.some((m) => m.medication_name === 'Atorvastatin')).toBe(true);
    expect(ctx.snapshot?.conditions.some((c) => c.diagnosis === 'Primary hyperlipidemia')).toBe(true);
  });

  it('persists SQLite records & JWT secret across restart, forwards auth in RecordsCompanion (401 when signed out), and leaves 0 orphan python', async () => {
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
        headers: { Authorization: `Bearer ${accessTokenA}` },
      }),
      restarted.apiRequest('/api/v1/medications/', '', {
        headers: { Cookie: sessionCookieA },
      }),
      restarted.apiRequest('/api/v1/conditions/', '', {
        headers: { Cookie: sessionCookieA },
      }),
    ]);
    expect(patientAfter.status).toBe(200);
    expect(medsAfter.status).toBe(200);
    expect(condsAfter.status).toBe(200);

    const persistedPatient = (await patientAfter.json()) as { id: number; first_name: string };
    expect(persistedPatient.id).toBe(patientAId);
    expect(persistedPatient.first_name).toBe('Alex');

    const persistedMeds = (await medsAfter.json()) as Array<{ medication_name: string; dosage: string }>;
    expect(persistedMeds.some((m) => m.medication_name === 'Atorvastatin' && m.dosage === '20mg')).toBe(true);

    const persistedConds = (await condsAfter.json()) as Array<{ diagnosis: string }>;
    expect(persistedConds.some((c) => c.diagnosis === 'Primary hyperlipidemia')).toBe(true);

    const mockIntegration: RecordsIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const signal = new AbortController().signal;

    // Signed-out RecordsCompanion MUST fail closed with 401 (no PHI bypass or caching)
    let activeCookie: string | null = null;
    const companion = new RecordsCompanion(mockIntegration, restarted, () => activeCookie);

    await expect(companion.executeOperation('records.get_summary', '{}', signal)).rejects.toThrow(
      'MEDIKEEP_REQUEST_401',
    );
    await expect(companion.executeOperation('records.list_medications', '{}', signal)).rejects.toThrow(
      'MEDIKEEP_REQUEST_401',
    );

    // Sign in User A -> RecordsCompanion forwards Electron session cookie and returns scoped synthetic records
    activeCookie = sessionCookieA;
    const summary = (await companion.executeOperation('records.get_summary', '{}', signal)) as {
      patient_count: number;
      totals: { medications: number; active_medications: number; conditions: number };
      patients: Array<{ patient_id: number; display_name: string; active_conditions: Array<{ diagnosis: string }> }>;
    };
    expect(summary.patient_count).toBe(1);
    expect(summary.totals.active_medications).toBe(1);
    expect(summary.patients[0]?.patient_id).toBe(patientAId);
    expect(summary.patients[0]?.display_name).toBe('Alex Chen');
    // Strict privacy check: never leak credentials, tokens, email, password hashes, or User B
    const summaryText = JSON.stringify(summary);
    expect(summaryText).not.toContain('password');
    expect(summaryText).not.toContain('alex.chen@example.com');
    expect(summaryText).not.toContain(accessTokenA);
    expect(summaryText).not.toContain('Jordan');

    const medsResult = (await companion.executeOperation(
      'records.list_medications',
      JSON.stringify({ patient_id: patientAId, status: 'active', limit: 20 }),
      signal,
    )) as { count: number; medications: Array<{ medication_name: string; dosage: string }> };
    expect(medsResult.count).toBe(1);
    expect(medsResult.medications[0]?.medication_name).toBe('Atorvastatin');
    expect(medsResult.medications[0]?.dosage).toBe('20mg');

    // Cross-patient access through RecordsCompanion fails closed with 403
    await expect(
      companion.executeOperation('records.get_summary', JSON.stringify({ patient_id: patientBId }), signal),
    ).rejects.toThrow('MEDIKEEP_REQUEST_403');
    await expect(
      companion.executeOperation('records.list_medications', JSON.stringify({ patient_id: patientBId }), signal),
    ).rejects.toThrow('MEDIKEEP_REQUEST_403');

    // Fail-closed validation checks
    await expect(
      companion.executeOperation('records.get_summary', JSON.stringify({ unknown_key: true }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');
    await expect(
      companion.executeOperation('records.get_summary', JSON.stringify({ patient_id: 999999 }), signal),
    ).rejects.toThrow('MEDIKEEP_PATIENT_NOT_FOUND');
    await expect(
      companion.executeOperation('records.list_medications', JSON.stringify({ status: 'bogus' }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');
    await expect(
      companion.executeOperation('records.list_medications', JSON.stringify({ limit: 500 }), signal),
    ).rejects.toThrow('MEDIKEEP_INVALID_INPUT');

    // Immediate logout -> next RecordsCompanion call MUST fail closed with 401 (zero cached PHI)
    activeCookie = null;
    await expect(companion.executeOperation('records.get_summary', '{}', signal)).rejects.toThrow(
      'MEDIKEEP_REQUEST_401',
    );

    // Full serve() registration / poll / complete / unregister proof (both signed-in & signed-out calls)
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target:medikeep-records-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    const completedCalls: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
    let resolveAllCompleted!: () => void;
    const allCompletedPromise = new Promise<void>((resolve) => {
      resolveAllCompleted = resolve;
    });
    const completeProvider = vi.fn().mockImplementation(async (payload: { callId: string; resultJson: string; errorCode: string }) => {
      completedCalls.push(payload);
      if (completedCalls.length >= 2) {
        resolveAllCompleted();
      }
      return {};
    });

    let serveCookie: string | null = sessionCookieA;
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
        if (pollCount === 2) {
          // Wait for first call to finish, then sign out and deliver second call
          while (completedCalls.length < 1) {
            await new Promise((r) => setTimeout(r, 10));
          }
          serveCookie = null;
          return {
            calls: [
              {
                callId: 'records-call-signed-out',
                targetRef: 'target:medikeep-records-1',
                consumerRef: 'consumer:wellness-app',
                operation: 'records.get_summary',
                inputJson: '{}',
              },
            ],
            canceledCallIds: [],
          };
        }
        await allCompletedPromise;
        servedCompanion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };

    const servedCompanion = new RecordsCompanion(liveIntegration, restarted, () => serveCookie);
    await servedCompanion.serve();

    expect(registerProvider).toHaveBeenCalledTimes(1);
    expect(registerProvider.mock.calls[0]?.[0]?.integrationId).toBe(MEDIKEEP_RECORDS_INTEGRATION_ID);
    expect(MEDIKEEP_RECORDS_OPERATIONS.every((op) => op.retryPolicy === 'none' && op.supportsCancel === false)).toBe(true);

    const firstCompletion = completedCalls.find((c) => c.callId === 'records-call-1');
    expect(firstCompletion?.errorCode).toBe('');
    const callPayload = JSON.parse(firstCompletion?.resultJson ?? '{}') as {
      count: number;
      medications: Array<{ medication_name: string }>;
    };
    expect(callPayload.count).toBe(1);
    expect(callPayload.medications[0]?.medication_name).toBe('Atorvastatin');

    const signedOutCompletion = completedCalls.find((c) => c.callId === 'records-call-signed-out');
    expect(signedOutCompletion?.errorCode).toBe('MEDIKEEP_REQUEST_401');
    expect(signedOutCompletion?.resultJson).toBe('');

    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target:medikeep-records-1' });

    const secondPid = restarted.getChildPid();
    expect(secondPid).toBeGreaterThan(0);
    await restarted.stop();
    expect(isPidAlive(secondPid!)).toBe(false);
  });
});

describe('On-Device Health Records Copilot, PHI Logout Hygiene & Optional Lab/Rx OCR Helpers', () => {
  const sampleContextA: LiveHealthContext = {
    authenticated: true,
    user_id: 101,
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

  const sampleContextB: LiveHealthContext = {
    authenticated: true,
    user_id: 202,
    app_version: '0.76.1',
    active_patient_id: 2,
    patients: [{ id: 2, display_name: 'Jordan Lee', is_self_record: true, birth_date: '1991-09-20' }],
    snapshot: {
      patient: { id: 2, display_name: 'Jordan Lee', birth_date: '1991-09-20', gender: 'OTHER', blood_type: 'A-' },
      counts: {
        medications: 0,
        active_medications: 0,
        conditions: 0,
        active_conditions: 0,
        allergies: 0,
        lab_results: 0,
        vitals: 0,
        immunizations: 0,
        encounters: 0,
      },
      medications: [],
      conditions: [],
      allergies: [],
      lab_results: [],
      vitals: [],
      encounters: [],
    },
  };

  it('clears Copilot PHI immediately on logout, account switch, and session invalidation while preserving drafts on retained transient disconnect', async () => {
    const state = {
      aborted: 0,
      output: 'LDL 138 mg/dL explanation for Alex Chen',
      prompt: 'Explain my Atorvastatin dose',
      patientsRendered: ['Alex Chen'],
      summary: 'Alex Chen · 1 active meds',
      notice: 'Loaded' as string | null,
      drawerOpen: true,
    };

    const adapter: CopilotPhiDomAdapter = {
      abortActive: () => {
        state.aborted += 1;
      },
      clearOutput: () => {
        state.output = '';
      },
      clearPrompt: () => {
        state.prompt = '';
      },
      clearPatients: () => {
        state.patientsRendered = [];
      },
      setSummary: (text) => {
        state.summary = text;
      },
      setNotice: (msg) => {
        state.notice = msg;
      },
      closeDrawer: () => {
        state.drawerOpen = false;
      },
      renderContext: (ctx) => {
        state.patientsRendered = ctx.patients.map((p) => p.display_name);
        state.summary = ctx.authenticated && ctx.snapshot ? ctx.snapshot.patient.display_name : SIGNED_OUT_SUMMARY;
      },
    };

    const controller = createCopilotPhiSessionController(adapter);

    // 0a. Signed-out pasted text / OCR output MUST be preserved across unauthenticated context refreshes
    const unauthContext: LiveHealthContext = {
      authenticated: false,
      user_id: null,
      app_version: '0.76.1',
      active_patient_id: null,
      patients: [],
      snapshot: null,
    };
    state.prompt = 'Extracted document text (review for accuracy):\nLIPID PANEL\nLDL 138 mg/dL';
    state.output = '';
    controller.applyLoadedContext(unauthContext);
    expect(state.prompt).toBe('Extracted document text (review for accuracy):\nLIPID PANEL\nLDL 138 mg/dL');
    expect(state.aborted).toBe(0);
    // Simulates clicking runBtn while still signed out (unauthenticated -> unauthenticated refresh)
    controller.applyLoadedContext(unauthContext);
    expect(state.prompt).toBe('Extracted document text (review for accuracy):\nLIPID PANEL\nLDL 138 mg/dL');
    expect(state.aborted).toBe(0);

    // 0b. Transition from authenticated -> unauthenticated MUST wipe prompt + PHI
    state.prompt = 'Explain my Atorvastatin dose';
    state.output = 'LDL 138 mg/dL explanation for Alex Chen';
    controller.applyLoadedContext(sampleContextA);
    expect(controller.getLatestContext()?.snapshot?.patient.display_name).toBe('Alex Chen');
    controller.applyLoadedContext(unauthContext);
    expect(state.aborted).toBe(1);
    expect(state.prompt).toBe('');
    expect(state.output).toBe('');
    expect(state.patientsRendered).toEqual([]);
    expect(controller.getActiveUserId()).toBeNull();
    expect(controller.getSelectedPatientId()).toBeNull();

    // Load User A for authenticated lifecycle checks
    state.prompt = 'Explain my Atorvastatin dose';
    state.output = 'LDL 138 mg/dL explanation for Alex Chen';
    controller.applyLoadedContext(sampleContextA);
    expect(controller.getLatestContext()?.snapshot?.patient.display_name).toBe('Alex Chen');
    expect(controller.getActiveUserId()).toBe(101);
    expect(controller.getSelectedPatientId()).toBe(1);

    // 1. Retained transient disconnect MUST preserve user work & loaded context
    expect(shouldClearPhiOnScopeChange({ retained: true, reason: 'transient-disconnect' })).toBe(false);
    controller.handleShellScopeChange({ retained: true, reason: 'transient-disconnect' });
    expect(state.prompt).toBe('Explain my Atorvastatin dose');
    expect(state.output).toContain('Alex Chen');
    expect(state.drawerOpen).toBe(true);
    expect(controller.getLatestContext()?.active_patient_id).toBe(1);

    // 2. MediKeep logout MUST clear all PHI, abort in-flight work, and close drawer
    expect(classifyMediKeepAuthFetch('/api/v1/auth/logout', undefined, 'https://medikeep.invalid')).toBe('logout');
    expect(classifyMediKeepAuthFetch('/api/v1/auth/login', undefined, 'https://medikeep.invalid')).toBe('account-switch');
    expect(classifyMediKeepAuthFetch('/api/v1/medications/', 401, 'https://medikeep.invalid')).toBe('unauthorized');
    expect(classifyMediKeepAuthFetch('https://other.invalid/api/v1/auth/logout', undefined, 'https://medikeep.invalid')).toBeNull();

    const abortedBeforeLogout = state.aborted;
    controller.handleMediKeepAuthTransition('logout');
    expect(state.aborted).toBe(abortedBeforeLogout + 1);
    expect(controller.getLatestContext()).toBeNull();
    expect(controller.getActiveUserId()).toBeNull();
    expect(controller.getSelectedPatientId()).toBeNull();
    expect(state.output).toBe('');
    expect(state.prompt).toBe('');
    expect(state.patientsRendered).toEqual([]);
    expect(state.drawerOpen).toBe(false);
    expect(state.summary).toBe(SIGNED_OUT_SUMMARY);

    // 3. Re-load User A, then test Nimi session invalidation (signed-out / revoked / non-retained)
    state.drawerOpen = true;
    state.prompt = 'Synthetic lab question';
    state.output = 'Synthetic lab answer';
    controller.applyLoadedContext(sampleContextA);

    expect(shouldClearPhiOnScopeChange({ retained: false, reason: 'signed-out' })).toBe(true);
    expect(shouldClearPhiOnScopeChange({ retained: false, reason: 'revoked' })).toBe(true);
    expect(shouldClearPhiOnScopeChange({ retained: true, reason: 'session-changed' })).toBe(true);
    controller.handleShellScopeChange({ retained: false, reason: 'signed-out' });
    expect(controller.getLatestContext()).toBeNull();
    expect(state.output).toBe('');
    expect(state.prompt).toBe('');
    expect(state.drawerOpen).toBe(false);

    // 4. Re-load User A, then revoke event clears PHI
    state.drawerOpen = true;
    state.prompt = 'Private note';
    state.output = 'Private summary';
    controller.applyLoadedContext(sampleContextA);
    controller.handleShellRevoked();
    expect(controller.getLatestContext()).toBeNull();
    expect(state.output).toBe('');
    expect(state.prompt).toBe('');
    expect(state.drawerOpen).toBe(false);

    // 5. Re-load User A, then account switch to User B clears User A's prompt & output before binding User B
    state.drawerOpen = true;
    state.prompt = 'Alex private prompt';
    state.output = 'Alex private output';
    controller.applyLoadedContext(sampleContextA);
    controller.applyLoadedContext(sampleContextB);
    expect(state.prompt).toBe('');
    expect(state.output).toBe('');
    expect(controller.getActiveUserId()).toBe(202);
    expect(controller.getSelectedPatientId()).toBe(2);
    expect(state.patientsRendered).toEqual(['Jordan Lee']);

    // 6. Context error (e.g. 403 forced password change) clears all PHI immediately
    state.prompt = 'Jordan prompt';
    state.output = 'Jordan output';
    controller.handleContextError(new MediKeepContextHttpError(403, 'Password change required before accessing this resource.'));
    expect(controller.getLatestContext()).toBeNull();
    expect(state.prompt).toBe('');
    expect(state.output).toBe('');
    expect(state.patientsRendered).toEqual([]);
    expect(state.summary).toContain('Password change required');

    // 7. Fetch observer automatically fires logout & 401 transitions to clear PHI
    const observedTransitions: string[] = [];
    const fakeWindow = {
      location: { origin: 'https://medikeep.invalid' },
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/medications/')) {
          return new Response(null, { status: 401 });
        }
        return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
      }) as unknown as typeof fetch,
    };
    installAuthFetchObserver(fakeWindow, (kind) => observedTransitions.push(kind));
    await fakeWindow.fetch('/api/v1/auth/logout', { method: 'POST' });
    await fakeWindow.fetch('/api/v1/medications/');
    expect(observedTransitions).toContain('logout');
    expect(observedTransitions).toContain('unauthorized');
  });

  it('grounds Health Records Copilot prompts in live SQLite records with non-medical-advice guardrails', () => {
    const labMessages = buildHealthCopilotMessages('labs', 'Explain my LDL result.', sampleContextA);
    expect(labMessages[0]?.text).toContain('NEVER diagnose medical conditions');
    expect(labMessages[0]?.text).toContain('LDL Cholesterol: 138 mg/dL');
    expect(labMessages[0]?.text).toContain('Atorvastatin');

    const visitMessages = buildHealthCopilotMessages('visit-prep', '', sampleContextA);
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

  it('enforces App Shell 0.28.0 hard-cut PHI isolation (late-mount revoked, stable viewKey tracking, session-changed, direct viewKey switch, view===null non-revocation, monotonic accountEpoch write-back guard)', () => {
    const makeHarness = () => {
      const state = {
        aborted: 0,
        output: '',
        prompt: '',
        patientsRendered: [] as string[],
        summary: '',
        notice: null as string | null,
        drawerOpen: true,
      };
      const adapter: CopilotPhiDomAdapter = {
        abortActive: () => {
          state.aborted += 1;
        },
        clearOutput: () => {
          state.output = '';
        },
        clearPrompt: () => {
          state.prompt = '';
        },
        clearPatients: () => {
          state.patientsRendered = [];
        },
        setSummary: (text) => {
          state.summary = text;
        },
        setNotice: (msg) => {
          state.notice = msg;
        },
        closeDrawer: () => {
          state.drawerOpen = false;
        },
        renderContext: (ctx) => {
          state.patientsRendered = ctx.patients.map((p) => p.display_name);
          state.summary = ctx.authenticated && ctx.snapshot ? ctx.snapshot.patient.display_name : SIGNED_OUT_SUMMARY;
        },
      };
      const controller = createCopilotPhiSessionController(adapter);
      return { state, controller };
    };

    const makeMockShell = (initialSnapshot: ShellSnapshotLike | null = null): EventTarget & ShellEventTargetLike & { snapshot: ShellSnapshotLike | null } => {
      const target = new EventTarget() as EventTarget & ShellEventTargetLike & { snapshot: ShellSnapshotLike | null };
      target.snapshot = initialSnapshot;
      return target;
    };

    // 1. Late-mount `snapshot.revoked === true` MUST purge PHI immediately and bump accountEpoch
    {
      const { state, controller } = makeHarness();
      state.prompt = 'Synthetic draft for Alex Chen';
      state.output = 'Synthetic LDL summary';
      controller.applyLoadedContext(sampleContextA);
      const epochBefore = controller.getAccountEpoch();

      const revokedShell = makeMockShell({ revoked: true, view: null });
      const detach = attachCopilotPhiShellLifecycle(revokedShell, controller);

      expect(controller.getAccountEpoch()).toBeGreaterThan(epochBefore);
      expect(controller.getActiveViewKey()).toBeNull();
      expect(controller.getLatestContext()).toBeNull();
      expect(state.prompt).toBe('');
      expect(state.output).toBe('');
      expect(state.patientsRendered).toEqual([]);
      expect(state.drawerOpen).toBe(false);
      expect(state.aborted).toBe(1);
      detach();
    }

    // 2. `snapshot.view === null` WITHOUT `snapshot.revoked === true` MUST NOT be treated as revocation
    {
      const { state, controller } = makeHarness();
      state.prompt = 'Synthetic guest draft text';
      state.output = 'Synthetic explanation';
      controller.applyLoadedContext(sampleContextA);
      const epochBefore = controller.getAccountEpoch();

      const nullViewShell = makeMockShell({ revoked: false, view: null });
      const detach = attachCopilotPhiShellLifecycle(nullViewShell, controller);

      expect(controller.getAccountEpoch()).toBe(epochBefore);
      expect(controller.getLatestContext()?.active_patient_id).toBe(1);
      expect(state.prompt).toBe('Synthetic guest draft text');
      expect(state.output).toBe('Synthetic explanation');
      expect(state.drawerOpen).toBe(true);

      // Subsequent state-change with view: null and revoked: false also must NOT revoke
      nullViewShell.snapshot = { revoked: false, view: null };
      nullViewShell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: nullViewShell.snapshot } }));
      expect(controller.getAccountEpoch()).toBe(epochBefore);
      expect(state.prompt).toBe('Synthetic guest draft text');
      detach();
    }

    // 3. First-time connect (`retained: false, reason: 'connected'`) MUST NOT wipe drafts;
    //    stable `viewKey` is tracked (ignoring ephemeral `scope.viewKey`);
    //    same-view transient disconnect + reconnect preserves drafts;
    //    `session-changed` & direct connected `viewKey` switch purge PHI & guard stale write-backs!
    {
      const { state, controller } = makeHarness();
      const shell = makeMockShell({ revoked: false, view: null });
      const detach = attachCopilotPhiShellLifecycle(shell, controller);

      state.prompt = 'Synthetic question about LDL';
      state.output = 'Synthetic draft output';
      controller.applyLoadedContext(sampleContextA);
      const epochInitial = controller.getAccountEpoch();

      // First-time connect arrives with retained: false (classic 0.28.0 bug trap)
      expect(shouldClearPhiOnScopeChange({ retained: false, reason: 'connected', viewKey: 'view-alpha' }, null)).toBe(false);
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: {
            scope: { viewKey: 'connection-1' },
            viewKey: 'view-alpha',
            retained: false,
            reason: 'connected',
          },
        }),
      );
      expect(controller.getActiveViewKey()).toBe('view-alpha');
      expect(controller.getAccountEpoch()).toBe(epochInitial);
      expect(state.prompt).toBe('Synthetic question about LDL');
      expect(state.output).toBe('Synthetic draft output');
      expect(state.drawerOpen).toBe(true);

      // Same-view transient disconnect (`retained: true`) aborts in-flight stream without purging vault or draft
      const abortsBeforeTransient = state.aborted;
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: {
            scope: null,
            viewKey: 'view-alpha',
            retained: true,
            reason: 'transient-disconnect',
          },
        }),
      );
      expect(state.aborted).toBe(abortsBeforeTransient + 1);
      expect(controller.getAccountEpoch()).toBe(epochInitial);
      expect(controller.getActiveViewKey()).toBe('view-alpha');
      expect(state.prompt).toBe('Synthetic question about LDL');
      expect(state.output).toBe('Synthetic draft output');
      expect(controller.getLatestContext()?.active_patient_id).toBe(1);
      expect(state.drawerOpen).toBe(true);

      // Reconnect on SAME stable viewKey with NEW ephemeral scope.viewKey MUST preserve draft
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: {
            scope: { viewKey: 'connection-2' },
            viewKey: 'view-alpha',
            retained: true,
            reason: 'connected',
          },
        }),
      );
      expect(controller.getAccountEpoch()).toBe(epochInitial);
      expect(state.prompt).toBe('Synthetic question about LDL');
      expect(state.drawerOpen).toBe(true);

      // Start an async context/OCR operation at epochInitial, then fire direct connected viewKey switch -> view-beta
      const capturedEpochA = controller.getAccountEpoch();
      expect(shouldClearPhiOnScopeChange({ retained: false, reason: 'connected', viewKey: 'view-beta' }, 'view-alpha')).toBe(true);
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: {
            scope: { viewKey: 'connection-3' },
            viewKey: 'view-beta',
            retained: false,
            reason: 'connected',
          },
        }),
      );
      const epochAfterSwitch = controller.getAccountEpoch();
      expect(epochAfterSwitch).toBeGreaterThan(capturedEpochA);
      expect(controller.isCurrentEpoch(capturedEpochA)).toBe(false);
      expect(controller.getActiveViewKey()).toBe('view-beta');
      expect(controller.getLatestContext()).toBeNull();
      expect(state.prompt).toBe('');
      expect(state.output).toBe('');
      expect(state.drawerOpen).toBe(false);

      // Stale in-flight context fetch / error from capturedEpochA MUST NOT write back PHI!
      expect(controller.applyLoadedContext(sampleContextA, capturedEpochA)).toBe(false);
      expect(controller.handleContextError(new Error('stale error'), capturedEpochA)).toBe(false);
      expect(controller.getLatestContext()).toBeNull();
      expect(state.patientsRendered).toEqual([]);

      // Re-load synthetic User B at new epoch, then fire `session-changed` -> purges PHI & bumps epoch monotonically
      state.drawerOpen = true;
      state.prompt = 'Jordan synthetic prompt';
      state.output = 'Jordan synthetic output';
      expect(controller.applyLoadedContext(sampleContextB, epochAfterSwitch)).toBe(true);
      const epochBeforeSessionChanged = controller.getAccountEpoch();

      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: {
            scope: null,
            viewKey: null,
            retained: false,
            reason: 'session-changed',
          },
        }),
      );
      expect(controller.getAccountEpoch()).toBeGreaterThan(epochBeforeSessionChanged);
      expect(controller.isCurrentEpoch(epochBeforeSessionChanged)).toBe(false);
      expect(controller.getLatestContext()).toBeNull();
      expect(state.prompt).toBe('');
      expect(state.output).toBe('');
      expect(state.drawerOpen).toBe(false);

      // Stale OCR/AI callback from epochBeforeSessionChanged rejected
      expect(controller.applyLoadedContext(sampleContextB, epochBeforeSessionChanged)).toBe(false);
      detach();
    }
  });
});

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.join(appRoot, 'frontend');
const frontendBuildDir = path.join(frontendDir, 'build');
const venvDir = path.join(appRoot, '.venv');
const isWindows = process.platform === 'win32';
const venvPython = path.join(venvDir, isWindows ? 'Scripts' : 'bin', isWindows ? 'python.exe' : 'python');

const IMPORT_CHECK_SCRIPT = [
  'import json, sqlite3, sys',
  'import fastapi, sqlalchemy, alembic, aiosqlite, uvicorn, pydicom, bcrypt, jwt, pydantic, apscheduler, reportlab, pdfplumber, PIL',
  'print(json.dumps({',
  '  "python": f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}",',
  '  "sqlite": sqlite3.sqlite_version,',
  '  "fastapi": getattr(fastapi, "__version__", "unknown"),',
  '  "sqlalchemy": getattr(sqlalchemy, "__version__", "unknown"),',
  '  "alembic": getattr(alembic, "__version__", "unknown"),',
  '  "aiosqlite": getattr(aiosqlite, "__version__", "unknown"),',
  '  "uvicorn": getattr(uvicorn, "__version__", "unknown"),',
  '  "pydicom": getattr(pydicom, "__version__", "unknown"),',
  '}))',
].join('\n');

const SKIP_DEV_PACKAGES = new Set(['pylint', 'pytest', 'pytest-asyncio', 'pytest-html']);

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  });
  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${String(result.status)}`);
  }
}

function probePythonVersion(command, prefixArgs = []) {
  const result = spawnSync(
    command,
    [
      ...prefixArgs,
      '-c',
      'import json, sys; print(json.dumps({"exe": sys.executable, "major": sys.version_info[0], "minor": sys.version_info[1], "micro": sys.version_info[2]}))',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  if (result.error || result.status !== 0 || !result.stdout?.trim()) {
    return null;
  }
  try {
    const info = JSON.parse(result.stdout.trim().split(/\r?\n/u).pop() || '{}');
    if (typeof info.exe === 'string' && info.major === 3 && info.minor >= 11 && info.minor <= 12 && existsSync(info.exe)) {
      return info;
    }
  } catch {
    return null;
  }
  return null;
}

function findPreferredPython() {
  const candidates = [];
  if (process.env.MEDIKEEP_PYTHON_BIN?.trim()) {
    candidates.push([process.env.MEDIKEEP_PYTHON_BIN.trim(), []]);
  }

  const homeDir = os.homedir();
  if (isWindows) {
    candidates.push([path.join(homeDir, '.local', 'bin', 'python3.12.exe'), []]);
    const appData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    const uvPythonRoot = path.join(appData, 'uv', 'python');
    if (existsSync(uvPythonRoot)) {
      try {
        const uvDirs = readdirSync(uvPythonRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^cpython-3\.(?:12|11)\./u.test(entry.name))
          .map((entry) => entry.name)
          .sort((a, b) => b.localeCompare(a));
        for (const dirName of uvDirs) {
          candidates.push([path.join(uvPythonRoot, dirName, 'python.exe'), []]);
        }
      } catch {
        // Ignore unreadable uv python directory.
      }
    }
    candidates.push(['py', ['-3.12']]);
    candidates.push(['py', ['-3.11']]);
    candidates.push(['python3.12', []]);
    candidates.push(['python3.11', []]);
    candidates.push(['python3', []]);
    candidates.push(['python', []]);
  } else {
    candidates.push([path.join(homeDir, '.local', 'bin', 'python3.12'), []]);
    const uvPythonRoot = path.join(homeDir, '.local', 'share', 'uv', 'python');
    if (existsSync(uvPythonRoot)) {
      try {
        const uvDirs = readdirSync(uvPythonRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^cpython-3\.(?:12|11)\./u.test(entry.name))
          .map((entry) => entry.name)
          .sort((a, b) => b.localeCompare(a));
        for (const dirName of uvDirs) {
          candidates.push([path.join(uvPythonRoot, dirName, 'bin', 'python3'), []]);
        }
      } catch {
        // Ignore unreadable uv python directory.
      }
    }
    candidates.push(['/opt/homebrew/bin/python3.12', []]);
    candidates.push(['/usr/local/bin/python3.12', []]);
    candidates.push(['/usr/bin/python3.12', []]);
    candidates.push(['python3.12', []]);
    candidates.push(['python3.11', []]);
    candidates.push(['python3', []]);
    candidates.push(['python', []]);
  }

  let fallback = null;
  for (const [cmd, prefixArgs] of candidates) {
    if ((cmd.includes(path.sep) || cmd.includes('/')) && !existsSync(cmd)) {
      continue;
    }
    const info = probePythonVersion(cmd, prefixArgs);
    if (!info) continue;
    if (info.minor === 12) {
      return info;
    }
    if (!fallback) {
      fallback = info;
    }
  }
  if (fallback) {
    return fallback;
  }
  throw new Error('CPython 3.12 (or 3.11) not found. Set MEDIKEEP_PYTHON_BIN or install Python 3.12.');
}

function maxMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const stats = statSync(targetPath);
  if (stats.isFile()) return stats.mtimeMs;
  let latest = stats.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'build') continue;
    const childMax = maxMtimeMs(path.join(targetPath, entry.name));
    if (childMax > latest) latest = childMax;
  }
  return latest;
}

function buildUpstreamReactFrontend() {
  const indexHtml = path.join(frontendBuildDir, 'index.html');
  const assetsDir = path.join(frontendBuildDir, 'assets');
  const frontendNodeModules = path.join(frontendDir, 'node_modules');

  const sourceLatest = Math.max(
    maxMtimeMs(path.join(frontendDir, 'src')),
    maxMtimeMs(path.join(frontendDir, 'public')),
    maxMtimeMs(path.join(frontendDir, 'index.html')),
    maxMtimeMs(path.join(frontendDir, 'package.json')),
    maxMtimeMs(path.join(frontendDir, 'vite.config.ts')),
    maxMtimeMs(path.join(frontendDir, '.env.production')),
  );

  const builtFresh = existsSync(indexHtml)
    && existsSync(assetsDir)
    && statSync(indexHtml).mtimeMs >= sourceLatest;

  if (builtFresh) {
    process.stdout.write('[medikeep-runtime] Upstream React/Mantine/CornerstoneJS frontend build is already up to date.\n');
    return;
  }

  if (!existsSync(frontendNodeModules)) {
    process.stdout.write('[medikeep-runtime] Installing upstream MediKeep frontend dependencies...\n');
    const installArgs = existsSync(path.join(frontendDir, 'package-lock.json'))
      ? ['ci', '--no-progress', '--no-audit', '--no-fund']
      : ['install', '--no-save', '--no-progress', '--no-audit', '--no-fund'];
    if (isWindows) {
      runChecked('cmd.exe', ['/d', '/s', '/c', `npm ${installArgs.join(' ')}`], {
        cwd: frontendDir,
      });
    } else {
      runChecked('npm', installArgs, {
        cwd: frontendDir,
      });
    }
  }

  const viteBin = path.join(frontendNodeModules, 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new Error(`Upstream frontend Vite binary not found at ${viteBin}.`);
  }

  process.stdout.write('[medikeep-runtime] Building upstream MediKeep React/Mantine/CornerstoneJS frontend into frontend/build/...\n');
  runChecked(process.execPath, [viteBin, 'build'], {
    cwd: frontendDir,
    env: {
      ...process.env,
      GENERATE_SOURCEMAP: 'false',
      NODE_OPTIONS: process.env.NODE_OPTIONS
        ? `${process.env.NODE_OPTIONS} --max-old-space-size=4096`
        : '--max-old-space-size=4096',
    },
  });

  if (!existsSync(indexHtml) || !existsSync(assetsDir)) {
    throw new Error(`Upstream MediKeep frontend build did not produce ${indexHtml} and ${assetsDir}.`);
  }
}

function checkVenvReady() {
  if (!existsSync(venvPython)) {
    return null;
  }
  const pyInfo = probePythonVersion(venvPython);
  if (!pyInfo) {
    return null;
  }
  const result = spawnSync(venvPython, ['-c', IMPORT_CHECK_SCRIPT], {
    cwd: appRoot,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONNOUSERSITE: '1',
    },
  });
  if (result.error || result.status !== 0 || !result.stdout?.trim()) {
    return null;
  }
  try {
    return JSON.parse(result.stdout.trim().split(/\r?\n/u).pop() || 'null');
  } catch {
    return null;
  }
}

function parseRuntimeRequirements({ includePsycopg2 }) {
  const raw = readFileSync(path.join(appRoot, 'requirements.txt'), 'utf8');
  const lines = [];
  for (const line of raw.split(/\r?\n/u)) {
    const cleaned = line.replace(/\s+#.*$/u, '').trim();
    if (!cleaned || cleaned.startsWith('#')) continue;
    const pkgName = cleaned.split(/[<>=!~;\s\[]/u, 1)[0].toLowerCase().replace(/_/gu, '-');
    if (SKIP_DEV_PACKAGES.has(pkgName)) continue;
    if (!includePsycopg2 && pkgName === 'psycopg2-binary') continue;
    lines.push(cleaned);
  }
  return lines;
}

function preparePythonVenv() {
  const existing = checkVenvReady();
  if (existing) {
    process.stdout.write(
      `[medikeep-runtime] Verified .venv: Python ${existing.python}, SQLite ${existing.sqlite}, FastAPI ${existing.fastapi}, SQLAlchemy ${existing.sqlalchemy}, Alembic ${existing.alembic}, aiosqlite ${existing.aiosqlite}, Uvicorn ${existing.uvicorn}, pydicom ${existing.pydicom}\n`,
    );
    return;
  }

  const preferred = findPreferredPython();
  const existingProbe = existsSync(venvPython) ? probePythonVersion(venvPython) : null;
  if (!existingProbe) {
    if (existsSync(venvDir)) {
      process.stdout.write('[medikeep-runtime] Rebuilding incompatible .venv with supported CPython...\n');
      rmSync(venvDir, { recursive: true, force: true });
    }
    process.stdout.write(
      `[medikeep-runtime] Creating .venv with CPython ${preferred.major}.${preferred.minor}.${preferred.micro} (${preferred.exe})...\n`,
    );
    runChecked(preferred.exe, ['-m', 'venv', venvDir], { cwd: appRoot });
  }

  const pyEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONNOUSERSITE: '1',
  };

  process.stdout.write('[medikeep-runtime] Installing MediKeep Python FastAPI + SQLAlchemy + Alembic + SQLite + pydicom dependencies...\n');
  runChecked(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip', 'setuptools', 'wheel'], {
    cwd: appRoot,
    env: pyEnv,
  });

  const tempReqPath = path.join(venvDir, 'requirements-runtime.txt');
  const fullRequirements = parseRuntimeRequirements({ includePsycopg2: true });
  writeFileSync(tempReqPath, `${fullRequirements.join('\n')}\n`, 'utf8');

  const fullInstall = spawnSync(venvPython, ['-m', 'pip', 'install', '-r', tempReqPath], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
    env: pyEnv,
  });

  if (fullInstall.status !== 0) {
    process.stderr.write('[medikeep-runtime] Retrying SQLite-mode dependency installation without optional psycopg2-binary...\n');
    const sqliteRequirements = parseRuntimeRequirements({ includePsycopg2: false });
    writeFileSync(tempReqPath, `${sqliteRequirements.join('\n')}\n`, 'utf8');
    runChecked(venvPython, ['-m', 'pip', 'install', '-r', tempReqPath], {
      cwd: appRoot,
      env: pyEnv,
    });
  }

  const verified = checkVenvReady();
  if (!verified) {
    throw new Error('Failed to verify .venv installation of real MediKeep FastAPI + SQLAlchemy + Alembic + aiosqlite + Uvicorn + pydicom.');
  }
  process.stdout.write(
    `[medikeep-runtime] Ready: Python ${verified.python}, SQLite ${verified.sqlite}, FastAPI ${verified.fastapi}, SQLAlchemy ${verified.sqlalchemy}, Alembic ${verified.alembic}, aiosqlite ${verified.aiosqlite}, Uvicorn ${verified.uvicorn}, pydicom ${verified.pydicom}\n`,
  );
}

buildUpstreamReactFrontend();
preparePythonVenv();

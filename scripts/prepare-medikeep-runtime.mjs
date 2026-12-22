import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.join(appRoot, 'frontend');
const frontendBuildDir = path.join(frontendDir, 'build');
const localNimiDir = path.join(appRoot, '.nimi', 'local');
const runtimeRootDir = path.join(localNimiDir, 'medikeep-runtime');
const stagedPythonDir = path.join(runtimeRootDir, 'python');
const runtimeManifestPath = path.join(runtimeRootDir, 'runtime-manifest.json');
const pipCacheDir = path.join(localNimiDir, 'pip-cache');
const isWindows = process.platform === 'win32';

const RUNTIME_SCHEMA_VERSION = 2;
const PYTHON_MINOR_TAG = '3.12';
const SKIP_DEV_PACKAGES = new Set(['pylint', 'pytest', 'pytest-asyncio', 'pytest-html']);

/**
 * Pinned, SHA256-verified Astral python-build-standalone `install_only_stripped`
 * archives engineered for full relocatability on Windows x64 and macOS arm64.
 *
 * Portable Python contract for Nimi Python desktop apps:
 * - Zero `.venv`, zero `pyvenv.cfg`, zero host interpreter dependency, zero external `.pth` links
 * - Runtime dependencies installed directly (non-editable) into standalone `site-packages`
 * - Invoked in isolated no-bytecode mode (`-I -B -X utf8 -u`) with scrubbed `PYTHON*` env vars
 */
export const PORTABLE_PYTHON_BUILDS = Object.freeze({
  'win32-x64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.12.16',
    filename: 'cpython-3.12.16+20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    sha256: '51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da',
  }),
  'darwin-arm64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.12.16',
    filename: 'cpython-3.12.16+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    sha256: '608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255',
  }),
});

function getTargetPlatformKey() {
  return `${process.platform}-${process.arch}`;
}

function getPinnedPythonSpec() {
  const key = getTargetPlatformKey();
  const spec = PORTABLE_PYTHON_BUILDS[key];
  if (!spec) {
    throw new Error(
      `Unsupported host platform for portable MediKeep Python runtime: ${key}. Supported targets: ${Object.keys(PORTABLE_PYTHON_BUILDS).join(', ')}.`,
    );
  }
  return spec;
}

export function resolvePortablePythonExecutable(pythonRoot) {
  if (isWindows) {
    return path.join(pythonRoot, 'python.exe');
  }
  const versioned = path.join(pythonRoot, 'bin', `python${PYTHON_MINOR_TAG}`);
  if (existsSync(versioned)) {
    return versioned;
  }
  return path.join(pythonRoot, 'bin', 'python3');
}

export function resolvePortableSitePackagesDir(pythonRoot) {
  return isWindows
    ? path.join(pythonRoot, 'Lib', 'site-packages')
    : path.join(pythonRoot, 'lib', `python${PYTHON_MINOR_TAG}`, 'site-packages');
}

export function resolveStagedRuntimePaths(root = appRoot) {
  const runtimeDir = path.join(root, '.nimi', 'local', 'medikeep-runtime');
  const pythonDir = path.join(runtimeDir, 'python');
  return {
    runtimeDir,
    pythonDir,
    pythonExe: resolvePortablePythonExecutable(pythonDir),
    sitePackagesDir: resolvePortableSitePackagesDir(pythonDir),
    manifestPath: path.join(runtimeDir, 'runtime-manifest.json'),
  };
}

function readAppVersion() {
  const pkg = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new Error('package.json is missing a valid version string.');
  }
  return pkg.version.trim();
}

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

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function maxMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const stats = statSync(targetPath);
  if (stats.isFile()) return Math.floor(stats.mtimeMs);
  let latest = Math.floor(stats.mtimeMs);
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'build') continue;
    const childMax = maxMtimeMs(path.join(targetPath, entry.name));
    if (childMax > latest) latest = childMax;
  }
  return latest;
}

function parseRuntimeRequirements({ includePsycopg2 }) {
  const raw = readFileSync(path.join(appRoot, 'requirements.txt'), 'utf8');
  const lines = [];
  for (const line of raw.split(/\r?\n/u)) {
    const cleaned = line.replace(/\s+#.*$/u, '').trim();
    if (!cleaned || cleaned.startsWith('#')) continue;
    const pkgName = cleaned.split(/[<>=!~;\s[]/u, 1)[0].toLowerCase().replace(/_/gu, '-');
    if (SKIP_DEV_PACKAGES.has(pkgName)) continue;
    if (!includePsycopg2 && pkgName === 'psycopg2-binary') continue;
    lines.push(cleaned);
  }
  return lines;
}

function computeRuntimeFingerprint(spec, appVersion) {
  const requirementsSha256 = sha256File(path.join(appRoot, 'requirements.txt'));
  const payload = JSON.stringify({
    schema: RUNTIME_SCHEMA_VERSION,
    target: getTargetPlatformKey(),
    pythonReleaseTag: spec.releaseTag,
    pythonVersion: spec.pythonVersion,
    pythonSha256: spec.sha256,
    appVersion,
    requirementsSha256,
  });
  return createHash('sha256').update(payload).digest('hex');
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

async function ensureStandalonePythonArchive(spec) {
  const explicitArchive = process.env.NIMI_PYTHON_STANDALONE_ARCHIVE?.trim();
  if (explicitArchive) {
    const resolved = path.resolve(explicitArchive);
    if (!existsSync(resolved)) {
      throw new Error(`NIMI_PYTHON_STANDALONE_ARCHIVE does not exist: ${resolved}`);
    }
    const actualSha = sha256File(resolved);
    if (actualSha !== spec.sha256) {
      throw new Error(
        `SHA256 mismatch for NIMI_PYTHON_STANDALONE_ARCHIVE (${resolved}): expected ${spec.sha256}, got ${actualSha}`,
      );
    }
    return resolved;
  }

  const cacheDir = process.env.NIMI_PYTHON_STANDALONE_CACHE_DIR?.trim()
    ? path.resolve(process.env.NIMI_PYTHON_STANDALONE_CACHE_DIR.trim())
    : path.join(localNimiDir, 'python-standalone');
  mkdirSync(cacheDir, { recursive: true });
  const archivePath = path.join(cacheDir, spec.filename);

  if (existsSync(archivePath)) {
    const actualSha = sha256File(archivePath);
    if (actualSha === spec.sha256) {
      process.stdout.write(`[medikeep-runtime] Reusing verified standalone Python archive: ${spec.filename}\n`);
      return archivePath;
    }
    process.stdout.write(`[medikeep-runtime] Cached archive checksum mismatch; re-downloading ${spec.filename}...\n`);
    rmSync(archivePath, { force: true });
  }

  process.stdout.write(
    `[medikeep-runtime] Downloading pinned standalone CPython ${spec.pythonVersion} (${spec.releaseTag})...\n`,
  );
  const response = await fetch(spec.url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'nimi-medikeep-runtime-builder' },
  });
  if (!response.ok) {
    throw new Error(`Failed to download standalone Python (${response.status} ${response.statusText}): ${spec.url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  if (actualSha !== spec.sha256) {
    throw new Error(
      `SHA256 verification failed for ${spec.filename}: expected ${spec.sha256}, got ${actualSha}`,
    );
  }
  const tempPart = `${archivePath}.${process.pid}.part`;
  writeFileSync(tempPart, bytes);
  renameSync(tempPart, archivePath);
  process.stdout.write(
    `[medikeep-runtime] Verified standalone Python archive SHA256 (${(bytes.length / (1024 * 1024)).toFixed(1)} MB).\n`,
  );
  return archivePath;
}

function buildInstallEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('PYTHON') || key.toUpperCase() === 'VIRTUAL_ENV') {
      delete env[key];
    }
  }
  env.PIP_DISABLE_PIP_VERSION_CHECK = '1';
  env.PIP_NO_PYTHON_VERSION_WARNING = '1';
  return env;
}

function walkTree(dirPath, visitor) {
  if (!existsSync(dirPath)) return;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    const lstat = lstatSync(fullPath);
    visitor(fullPath, entry.name, lstat);
    if (lstat.isDirectory()) {
      walkTree(fullPath, visitor);
    }
  }
}

function isPathInsideRoot(candidatePath, rootPath) {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedRoot = path.resolve(rootPath);
  if (isWindows) {
    const candLower = resolvedCandidate.toLowerCase();
    const rootLower = resolvedRoot.toLowerCase();
    return candLower === rootLower || candLower.startsWith(`${rootLower}${path.sep}`);
  }
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`);
}

function prunePortablePythonTree(pythonRoot) {
  const sitePackages = resolvePortableSitePackagesDir(pythonRoot);
  const stdlibDir = isWindows
    ? path.join(pythonRoot, 'Lib')
    : path.join(pythonRoot, 'lib', `python${PYTHON_MINOR_TAG}`);

  // Remove build headers, static libs, GUI/Tkinter, test suites, and pip CLI wrappers
  // (pip console wrappers embed absolute build-machine interpreter paths in shebangs/launchers).
  const removablePaths = [
    path.join(pythonRoot, 'include'),
    path.join(pythonRoot, 'libs'),
    path.join(pythonRoot, 'tcl'),
    path.join(pythonRoot, 'share'),
    path.join(pythonRoot, 'pythonw.exe'),
    path.join(stdlibDir, 'tkinter'),
    path.join(stdlibDir, 'idlelib'),
    path.join(stdlibDir, 'ensurepip'),
    path.join(stdlibDir, 'turtledemo'),
    path.join(stdlibDir, 'turtle.py'),
    path.join(stdlibDir, 'test'),
    path.join(stdlibDir, 'pydoc_data'),
  ];

  if (isWindows) {
    removablePaths.push(path.join(pythonRoot, 'Scripts'));
  }

  for (const target of removablePaths) {
    rmSync(target, { recursive: true, force: true });
  }

  if (!isWindows) {
    const binDir = path.join(pythonRoot, 'bin');
    if (existsSync(binDir)) {
      const keepBinNames = new Set(['python3', `python${PYTHON_MINOR_TAG}`]);
      for (const entry of readdirSync(binDir)) {
        if (!keepBinNames.has(entry)) {
          rmSync(path.join(binDir, entry), { recursive: true, force: true });
        }
      }
    }
  }

  // Remove pip itself (not required at runtime) and build-origin metadata (`direct_url.json`).
  if (existsSync(sitePackages)) {
    for (const entry of readdirSync(sitePackages)) {
      if (entry === 'pip' || /^pip-.*\.dist-info$/u.test(entry)) {
        rmSync(path.join(sitePackages, entry), { recursive: true, force: true });
      }
      if (entry.endsWith('.dist-info')) {
        rmSync(path.join(sitePackages, entry, 'direct_url.json'), { force: true });
      }
    }
  }

  // Remove all __pycache__ dirs and .pyc/.pyo files (which embed staging co_filename paths).
  const toDelete = [];
  walkTree(pythonRoot, (fullPath, name, lstat) => {
    if (lstat.isDirectory() && name === '__pycache__') {
      toDelete.push(fullPath);
    } else if (lstat.isFile() && (name.endsWith('.pyc') || name.endsWith('.pyo'))) {
      toDelete.push(fullPath);
    }
  });
  for (const target of toDelete) {
    rmSync(target, { recursive: true, force: true });
  }
}

function findHostPathViolations(text, forbiddenRoots) {
  const violations = [];
  const patterns = [
    { label: 'Windows drive path', regex: /[A-Za-z]:[\\/]/u },
    { label: 'file:// checkout URL', regex: /file:\/\/\//iu },
    { label: 'Unix absolute host path', regex: /(?:^|[\s"'=])\/(?:Users|home|opt|usr|Library|private|var|tmp|Volumes)\//u },
  ];
  for (const { label, regex } of patterns) {
    if (regex.test(text)) {
      violations.push(label);
    }
  }
  const normalizedText = text.toLowerCase();
  for (const root of forbiddenRoots) {
    if (!root) continue;
    const norm = root.toLowerCase();
    const slashNorm = norm.replace(/\\/gu, '/');
    if (normalizedText.includes(norm) || normalizedText.includes(slashNorm)) {
      violations.push(`host path reference (${root})`);
    }
  }
  return violations;
}

function assertZeroBytecodeArtifacts(rootDir, label) {
  const found = [];
  walkTree(rootDir, (fullPath, name, lstat) => {
    if (
      (lstat.isDirectory() && name === '__pycache__')
      || (lstat.isFile() && (name.endsWith('.pyc') || name.endsWith('.pyo')))
    ) {
      found.push(path.relative(rootDir, fullPath));
    }
  });
  if (found.length > 0) {
    throw new Error(
      `Portable Python ${label} must not contain bytecode artifacts (__pycache__/.pyc/.pyo); found ${found.slice(0, 10).join(', ')}`,
    );
  }
}

/**
 * Verifies that a staged or packaged MediKeep Python runtime is genuinely self-contained,
 * relocatable, and free of host/bytecode contamination:
 *  (a) Zero `.venv`, zero `pyvenv.cfg`, zero `__pycache__`/`.pyc`/`.pyo`, zero symlinks on Windows,
 *      zero external or host-absolute `.pth` / `direct_url.json` entries.
 *  (b) Executing the runtime under a scrubbed environment (`PATH=""`, zero `PYTHON*` env vars)
 *      with `-I -B -X utf8` proves `sys.dont_write_bytecode is True`, all `sys.path` entries and
 *      core MediKeep dependencies resolve strictly inside `pythonRoot`, and (when `projectRoot`
 *      is provided) imports real `app.main`, initializes SQLite + Alembic, and leaves zero bytecode
 *      written back into `pythonRoot` or the packaged runtime tree.
 */
export function verifyPortablePythonRuntime(pythonRoot, options = {}) {
  const resolvedRoot = path.resolve(pythonRoot);
  const pythonExe = resolvePortablePythonExecutable(resolvedRoot);
  if (!existsSync(pythonExe)) {
    throw new Error(`Portable Python executable not found at ${pythonExe}`);
  }

  const forbiddenRoots = [appRoot, os.homedir()].filter(Boolean);
  const pthFilesChecked = [];

  walkTree(resolvedRoot, (fullPath, name, lstat) => {
    const rel = path.relative(resolvedRoot, fullPath);
    const lowerName = name.toLowerCase();
    if (lowerName === 'pyvenv.cfg') {
      throw new Error(`Portable Python runtime must not contain host-bound pyvenv.cfg: ${rel}`);
    }
    if (lowerName === '.venv') {
      throw new Error(`Portable Python runtime must not contain .venv: ${rel}`);
    }
    if ((lstat.isDirectory() && name === '__pycache__') || (lstat.isFile() && (name.endsWith('.pyc') || name.endsWith('.pyo')))) {
      throw new Error(`Portable Python runtime must not contain bytecode artifact: ${rel}`);
    }
    if (isWindows && lstat.isSymbolicLink()) {
      throw new Error(`Portable Windows Python runtime must not contain symbolic links: ${rel}`);
    }
    if (lstat.isFile() && lowerName.endsWith('.pth')) {
      pthFilesChecked.push(rel);
      const contents = readFileSync(fullPath, 'utf8');
      const violations = findHostPathViolations(contents, forbiddenRoots);
      if (violations.length > 0) {
        throw new Error(
          `Portable Python .pth file ${rel} contains non-relocatable host path(s): ${violations.join(', ')}`,
        );
      }
      for (const rawLine of contents.split(/\r?\n/u)) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#') || /^import[\s(]/u.test(trimmed)) {
          continue;
        }
        const resolvedTarget = path.resolve(path.dirname(fullPath), trimmed);
        if (!isPathInsideRoot(resolvedTarget, resolvedRoot)) {
          throw new Error(
            `Portable Python .pth file ${rel} references external path outside runtime: ${trimmed}`,
          );
        }
      }
    }
    if (lstat.isFile() && lowerName === 'direct_url.json') {
      const contents = readFileSync(fullPath, 'utf8');
      const violations = findHostPathViolations(contents, forbiddenRoots);
      if (violations.length > 0) {
        throw new Error(
          `Portable Python metadata ${rel} contains non-relocatable host path(s): ${violations.join(', ')}`,
        );
      }
    }
  });

  const projectRoot = options.projectRoot ? path.resolve(options.projectRoot) : '';
  if (projectRoot) {
    const requiredProjectPaths = [
      path.join(projectRoot, 'app', 'main.py'),
      path.join(projectRoot, 'alembic.ini'),
      path.join(projectRoot, 'alembic', 'migrations'),
      path.join(projectRoot, 'frontend', 'build', 'index.html'),
    ];
    for (const reqPath of requiredProjectPaths) {
      if (!existsSync(reqPath)) {
        throw new Error(`Required MediKeep runtime file missing: ${reqPath}`);
      }
    }
    if (options.packaged) {
      if (!existsSync(path.join(projectRoot, 'medikeep_nimi_server.py'))) {
        throw new Error(`Packaged MediKeep ASGI launcher missing under ${projectRoot}`);
      }
      if (existsSync(path.join(projectRoot, '.venv')) || existsSync(path.join(projectRoot, 'pyvenv.cfg'))) {
        throw new Error(`Packaged MediKeep runtime must not contain .venv or pyvenv.cfg under ${projectRoot}`);
      }
      assertZeroBytecodeArtifacts(projectRoot, 'packaged medikeep-runtime');
    }
  }

  const tempVerifyDir = mkdtempSync(path.join(os.tmpdir(), 'medikeep-portable-verify-'));
  try {
    const verifyScript = [
      'import importlib.metadata as md',
      'import json, os, pathlib, sqlite3, sys',
      'expected_root = pathlib.Path(sys.argv[1]).resolve()',
      'project_root_arg = sys.argv[2]',
      'temp_dir = pathlib.Path(sys.argv[3]).resolve()',
      '',
      'def is_inside(candidate, root):',
      '    try:',
      '        pathlib.Path(candidate).resolve().relative_to(root)',
      '        return True',
      '    except Exception:',
      '        return False',
      '',
      'assert sys.dont_write_bytecode is True, "Python must run with -B (sys.dont_write_bytecode)"',
      'assert is_inside(sys.executable, expected_root), f"executable outside runtime: {sys.executable}"',
      'assert is_inside(sys.prefix, expected_root), f"sys.prefix outside runtime: {sys.prefix}"',
      'assert is_inside(sys.base_prefix, expected_root), f"sys.base_prefix outside runtime: {sys.base_prefix}"',
      'for entry in sys.path:',
      '    if not entry:',
      '        continue',
      '    assert is_inside(entry, expected_root), f"sys.path entry outside portable runtime: {entry}"',
      '',
      'import fastapi, sqlalchemy, alembic, aiosqlite, uvicorn, pydicom, bcrypt, jwt, pydantic, apscheduler, reportlab, pdfplumber, PIL, cryptography, matplotlib, numpy, mcp',
      'for mod in (fastapi, sqlalchemy, alembic, aiosqlite, uvicorn, pydicom, bcrypt, jwt, pydantic, reportlab, pdfplumber, PIL, cryptography, matplotlib, numpy, mcp):',
      '    mod_file = getattr(mod, "__file__", None)',
      '    assert mod_file and is_inside(mod_file, expected_root), f"{mod.__name__} imported from outside portable runtime: {mod_file}"',
      '',
      'app_title = None',
      'tables_count = 0',
      'if project_root_arg:',
      '    proj_root = pathlib.Path(project_root_arg).resolve()',
      '    db_path = temp_dir / "verify.db"',
      '    uploads_dir = temp_dir / "uploads"',
      '    backups_dir = temp_dir / "backups"',
      '    trash_dir = uploads_dir / "trash"',
      '    logs_dir = temp_dir / "logs"',
      '    for d in (uploads_dir, backups_dir, trash_dir, logs_dir):',
      '        d.mkdir(parents=True, exist_ok=True)',
      '    os.environ["DATABASE_URL"] = "sqlite:///" + str(db_path).replace("\\\\", "/")',
      '    os.environ["SECRET_KEY"] = "portable-verification-ephemeral-key-0123456789abcdef"',
      '    os.environ["UPLOAD_DIR"] = str(uploads_dir)',
      '    os.environ["BACKUP_DIR"] = str(backups_dir)',
      '    os.environ["TRASH_DIR"] = str(trash_dir)',
      '    os.environ["LOG_DIR"] = str(logs_dir)',
      '    os.environ["STATIC_DIR"] = str(proj_root / "frontend" / "build")',
      '    os.environ["CORS_ALLOWED_ORIGINS"] = "https://medikeep.invalid"',
      '    os.environ["RELEASE_CHECK_ENABLED"] = "False"',
      '    os.environ["WHATS_NEW_POPUP_ENABLED"] = "False"',
      '    os.environ["ENABLE_SEQUENCE_MONITORING"] = "False"',
      '    os.environ["SEQUENCE_CHECK_ON_STARTUP"] = "False"',
      '    os.environ["LOG_LEVEL"] = "WARNING"',
      '    sys.path.insert(0, str(proj_root))',
      '    import app.core.database.database as mk_db',
      '    from app.main import app as mk_app',
      '    from sqlalchemy import inspect as sa_inspect',
      '    mk_db.Base.metadata.create_all(bind=mk_db.engine)',
      '    tables_count = len(sa_inspect(mk_db.engine).get_table_names())',
      '    assert tables_count > 20, f"expected >20 MediKeep tables, got {tables_count}"',
      '    app_title = mk_app.title',
      '    assert app_title == "MediKeep", f"unexpected app title: {app_title}"',
      '    mk_db.engine.dispose()',
      '',
      'print(json.dumps({',
      '    "ok": True,',
      '    "python": f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}",',
      '    "sqlite": sqlite3.sqlite_version,',
      '    "fastapi": getattr(fastapi, "__version__", "unknown"),',
      '    "sqlalchemy": getattr(sqlalchemy, "__version__", "unknown"),',
      '    "alembic": getattr(alembic, "__version__", "unknown"),',
      '    "aiosqlite": getattr(aiosqlite, "__version__", "unknown"),',
      '    "uvicorn": getattr(uvicorn, "__version__", "unknown"),',
      '    "pydicom": getattr(pydicom, "__version__", "unknown"),',
      '    "fastapi_file": str(pathlib.Path(fastapi.__file__).resolve()),',
      '    "app_title": app_title,',
      '    "tables_count": tables_count,',
      '}))',
    ].join('\n');

    // Strictly scrubbed environment: empty PATH, zero PYTHON* / VIRTUAL_ENV vars.
    const scrubbedEnv = {
      PATH: '',
      TEMP: tempVerifyDir,
      TMP: tempVerifyDir,
      TMPDIR: tempVerifyDir,
      MPLCONFIGDIR: path.join(tempVerifyDir, 'mplconfig'),
      ...(isWindows && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    };

    const result = spawnSync(
      pythonExe,
      ['-I', '-B', '-X', 'utf8', '-c', verifyScript, resolvedRoot, projectRoot, tempVerifyDir],
      {
        cwd: tempVerifyDir,
        env: scrubbedEnv,
        encoding: 'utf8',
        windowsHide: true,
      },
    );

    if (result.error) {
      throw new Error(`Failed to execute portable Python verification (${pythonExe}): ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(
        `Portable Python verification failed (exit ${String(result.status)}):\nSTDOUT: ${result.stdout || ''}\nSTDERR: ${result.stderr || ''}`,
      );
    }

    // Confirm -B wrote zero bytecode into the portable runtime or packaged app tree.
    assertZeroBytecodeArtifacts(resolvedRoot, 'python runtime after verification');
    if (projectRoot && options.packaged) {
      assertZeroBytecodeArtifacts(projectRoot, 'packaged medikeep-runtime after verification');
    }

    const lines = result.stdout.trim().split(/\r?\n/u).filter(Boolean);
    const parsed = JSON.parse(lines[lines.length - 1] || '{}');
    return {
      ...parsed,
      pythonRoot: resolvedRoot,
      pythonExe,
      pthFilesChecked,
    };
  } finally {
    rmSync(tempVerifyDir, { recursive: true, force: true });
  }
}

function readExistingManifest() {
  if (!existsSync(runtimeManifestPath)) return null;
  try {
    return JSON.parse(readFileSync(runtimeManifestPath, 'utf8'));
  } catch {
    return null;
  }
}

export async function ensureMediKeepRuntimePrepared(options = {}) {
  const forceRebuild = options.force === true || process.env.MEDIKEEP_REBUILD_RUNTIME === '1';
  const spec = getPinnedPythonSpec();
  const appVersion = readAppVersion();

  buildUpstreamReactFrontend();

  const expectedFingerprint = computeRuntimeFingerprint(spec, appVersion);
  const existingManifest = readExistingManifest();
  if (
    !forceRebuild
    && existingManifest?.fingerprint === expectedFingerprint
    && existsSync(resolvePortablePythonExecutable(stagedPythonDir))
  ) {
    try {
      const verified = verifyPortablePythonRuntime(stagedPythonDir, { projectRoot: appRoot });
      process.stdout.write(
        `[medikeep-runtime] Verified portable runtime: Python ${verified.python}, SQLite ${verified.sqlite}, FastAPI ${verified.fastapi}, SQLAlchemy ${verified.sqlalchemy}, Alembic ${verified.alembic}, aiosqlite ${verified.aiosqlite}, Uvicorn ${verified.uvicorn}, pydicom ${verified.pydicom}\n`,
      );
      return { ...resolveStagedRuntimePaths(appRoot), verified };
    } catch (error) {
      process.stdout.write(
        `[medikeep-runtime] Existing staged runtime failed verification (${error instanceof Error ? error.message : String(error)}); rebuilding...\n`,
      );
    }
  }

  const archivePath = await ensureStandalonePythonArchive(spec);
  mkdirSync(runtimeRootDir, { recursive: true });
  mkdirSync(pipCacheDir, { recursive: true });

  const stagingWorkDir = mkdtempSync(path.join(runtimeRootDir, 'staging-'));
  try {
    process.stdout.write(`[medikeep-runtime] Extracting standalone Python ${spec.pythonVersion} into staging...\n`);
    runChecked('tar', ['-xzf', archivePath, '-C', stagingWorkDir], { cwd: appRoot });

    const stagingPythonRoot = path.join(stagingWorkDir, 'python');
    const stagingPythonExe = resolvePortablePythonExecutable(stagingPythonRoot);
    if (!existsSync(stagingPythonExe)) {
      throw new Error(`Extracted standalone Python archive did not contain ${stagingPythonExe}`);
    }

    const installEnv = buildInstallEnv();
    const tempReqPath = path.join(stagingWorkDir, 'requirements-runtime.txt');
    const fullRequirements = parseRuntimeRequirements({ includePsycopg2: true });
    writeFileSync(tempReqPath, `${fullRequirements.join('\n')}\n`, 'utf8');

    process.stdout.write('[medikeep-runtime] Installing MediKeep FastAPI + SQLAlchemy + Alembic + SQLite + pydicom dependencies...\n');
    const fullInstall = spawnSync(
      stagingPythonExe,
      [
        '-I',
        '-B',
        '-X',
        'utf8',
        '-m',
        'pip',
        'install',
        '--cache-dir',
        pipCacheDir,
        '--no-compile',
        '--no-warn-script-location',
        '--prefer-binary',
        '-r',
        tempReqPath,
      ],
      {
        cwd: appRoot,
        stdio: 'inherit',
        windowsHide: true,
        env: installEnv,
      },
    );

    if (fullInstall.error || fullInstall.status !== 0) {
      process.stderr.write('[medikeep-runtime] Retrying SQLite-mode dependency installation without optional psycopg2-binary...\n');
      const sqliteRequirements = parseRuntimeRequirements({ includePsycopg2: false });
      writeFileSync(tempReqPath, `${sqliteRequirements.join('\n')}\n`, 'utf8');
      runChecked(
        stagingPythonExe,
        [
          '-I',
          '-B',
          '-X',
          'utf8',
          '-m',
          'pip',
          'install',
          '--cache-dir',
          pipCacheDir,
          '--no-compile',
          '--no-warn-script-location',
          '--prefer-binary',
          '-r',
          tempReqPath,
        ],
        { cwd: appRoot, env: installEnv },
      );
    }

    process.stdout.write('[medikeep-runtime] Pruning build-only metadata, wrappers, and bytecode caches...\n');
    prunePortablePythonTree(stagingPythonRoot);

    process.stdout.write('[medikeep-runtime] Verifying staged portable Python runtime in scrubbed environment...\n');
    const stagingVerified = verifyPortablePythonRuntime(stagingPythonRoot, { projectRoot: appRoot });

    rmSync(stagedPythonDir, { recursive: true, force: true });
    renameSync(stagingPythonRoot, stagedPythonDir);

    // Re-verify after relocation to final staged directory to prove relocatability.
    const verified = verifyPortablePythonRuntime(stagedPythonDir, { projectRoot: appRoot });

    writeFileSync(
      runtimeManifestPath,
      `${JSON.stringify(
        {
          schemaVersion: RUNTIME_SCHEMA_VERSION,
          fingerprint: expectedFingerprint,
          target: getTargetPlatformKey(),
          pythonReleaseTag: spec.releaseTag,
          pythonVersion: verified.python,
          pythonArchiveSha256: spec.sha256,
          sqliteVersion: verified.sqlite,
          fastapiVersion: verified.fastapi,
          sqlalchemyVersion: verified.sqlalchemy,
          alembicVersion: verified.alembic,
          aiosqliteVersion: verified.aiosqlite,
          uvicornVersion: verified.uvicorn,
          pydicomVersion: verified.pydicom,
          stagingVerifiedFastapiFile: path.relative(stagingPythonRoot, stagingVerified.fastapi_file),
          preparedAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    process.stdout.write(
      `[medikeep-runtime] Ready (portable): Python ${verified.python}, SQLite ${verified.sqlite}, FastAPI ${verified.fastapi}, SQLAlchemy ${verified.sqlalchemy}, Alembic ${verified.alembic}, aiosqlite ${verified.aiosqlite}, Uvicorn ${verified.uvicorn}, pydicom ${verified.pydicom}\n`,
    );
    return { ...resolveStagedRuntimePaths(appRoot), verified };
  } finally {
    rmSync(stagingWorkDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  await ensureMediKeepRuntimePrepared();
}

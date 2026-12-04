import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  DEFAULT_DETAIL_COLUMNS,
  DEFAULT_DETAIL_COLUMN_WIDTHS,
  DETAIL_COLUMN_KEYS,
  DETAIL_COLUMN_MAX_WIDTH,
  DETAIL_COLUMN_MIN_WIDTH,
  IMAGE_EXTENSIONS,
  MEDIA_EXTENSIONS,
  NEW_FILE_TYPES,
  ROOT_PATH,
  WORKSPACE_LIMITS,
  normalizeWorkspacePath,
  type Breadcrumb,
  type ClipboardOperation,
  type DetailColumn,
  type DetailColumnKey,
  type DetailColumnWidths,
  type EntryKind,
  type EntryMediaDetails,
  type FilePreview,
  type FileSystemEntry,
  type GlobalSearchFilters,
  type GlobalSearchResult,
  type NewFileKind,
  type OperationResult,
  type PathMetadata,
  type PathProperties,
  type PersistedBrowserSession,
  type PersistedBrowserTab,
  type RecentEntry,
  type SavedSearch,
  type UndoResult,
  type UndoState,
  type Workspace,
  type WorkspaceNode,
  type WorkspaceShortcut,
  type WorkspaceState,
} from '../shared/types.js';
import { createFileTemplate } from './file-templates.js';
import {
  DOCUMENT_PREVIEW_EXTENSIONS,
  extractDocumentText,
  isContentSearchExtension,
} from './document-text.js';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const productionUrl = pathToFileURL(path.join(here, '../../dist/index.html')).href;
let mainWindow: BrowserWindow | null = null;
let flushing = false;
let flushTimeout: NodeJS.Timeout | null = null;
let workspaceSaveQueue = Promise.resolve();
let searchGeneration = 0;
let globalSearchGeneration = 0;
let undoing = false;
const thumbnailCache = new Map<string, { dataUrl: string | null; modifiedMs: number; size: number }>();
const previewCache = new Map<string, { preview: FilePreview; modifiedMs: number; size: number }>();
const mediaDetailsCache = new Map<string, { details: EntryMediaDetails; modifiedMs: number; size: number }>();
const maxThumbnailBytes = 50 * 1024 * 1024;
const maxThumbnailEdge = 256;
const maxCachedThumbnails = 250;
const maxCachedMediaDetails = 2000;
const MP4_EXTENSIONS = ['mp4', 'm4v', 'mov'];
const maxPreviewBytes = 1024 * 1024;
const maxPreviewEdge = 1024;
const maxCachedPreviews = 40;
const maxDocumentPreviewBytes = 20 * 1024 * 1024;
const maxGlobalResults = 500;
const maxGlobalScanned = 60000;
const maxGlobalMilliseconds = 20000;
const maxContentSearchBytes = 512 * 1024;
const maxContentDocumentBytes = 8 * 1024 * 1024;
const maxContentFilesPerSearch = 400;
const maxContentSearchMilliseconds = 8000;
const maxCachedContentTexts = 200;
const textPreviewExtensions = new Set([
  'txt', 'md', 'markdown', 'csv', 'log', 'ini', 'conf', 'json', 'xml', 'yaml', 'yml',
  'html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'h', 'cs',
  'rs', 'go', 'sh', 'ps1', 'bat', 'sql',
]);
const documentExtensions = new Set([
  'txt', 'md', 'rtf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf', 'csv', 'odt', 'ods', 'odp',
]);

interface UndoAction {
  done: boolean;
  run: () => Promise<{ message: string; destinations?: Record<string, string> }>;
}

interface UndoRecord {
  label: string;
  actions: UndoAction[];
}

const undoStack: UndoRecord[] = [];

function getUndoState(): UndoState {
  const latest = undoStack.at(-1);
  return {
    available: Boolean(latest),
    label: latest?.label ?? null,
    count: undoStack.length,
  };
}

function pushUndoRecord(label: string, actions: UndoAction[]): void {
  if (!actions.length) return;
  undoStack.push({ label, actions });
  if (undoStack.length > 50) undoStack.shift();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

function driveName(root: string): string {
  const letter = root.replace('\\', '').replace(':', '').toUpperCase();
  return letter === 'C' ? 'Disco local (C:)' : `Disco (${letter}:)`;
}

async function entryFromPath(
  targetPath: string,
  forcedKind?: 'drive' | 'special',
): Promise<FileSystemEntry> {
  const stats = await fs.stat(targetPath);
  const kind: EntryKind = forcedKind ?? (stats.isDirectory() ? 'folder' : 'file');
  const extension = kind === 'file' ? path.extname(targetPath).slice(1).toLowerCase() : '';
  return {
    path: targetPath,
    name: forcedKind === 'drive' ? driveName(targetPath) : path.basename(targetPath),
    kind,
    extension,
    size: kind === 'file' ? stats.size : 0,
    modified: stats.mtime.toISOString(),
    created: stats.birthtime.toISOString(),
  };
}

async function readDirectory(targetPath: string): Promise<FileSystemEntry[]> {
  const dirents = await fs.readdir(targetPath, { withFileTypes: true });
  const entries = await Promise.all(
    dirents.map(async (dirent) => {
      try {
        return await entryFromPath(path.join(targetPath, dirent.name));
      } catch {
        return null;
      }
    }),
  );
  return entries.filter((entry): entry is FileSystemEntry => entry !== null);
}

const directorySizeCache = new Map<string, { size: number; expiresAt: number }>();

async function calculateDirectorySize(targetPath: string, refresh = false): Promise<number> {
  const cacheKey = path.resolve(targetPath).toLowerCase();
  const cached = directorySizeCache.get(cacheKey);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.size;
  let total = 0;
  const pending = [targetPath];
  while (pending.length) {
    const current = pending.pop();
    if (!current) continue;
    let dirents;
    try { dirents = await fs.readdir(current, { withFileTypes: true }); } catch { continue; }
    for (const dirent of dirents) {
      const child = path.join(current, dirent.name);
      if (dirent.isDirectory()) pending.push(child);
      else if (dirent.isFile()) {
        try { total += (await fs.stat(child)).size; } catch { /* inaccessible file */ }
      }
    }
  }
  directorySizeCache.set(cacheKey, { size: total, expiresAt: Date.now() + 5 * 60 * 1000 });
  return total;
}

async function listRoots(): Promise<FileSystemEntry[]> {
  const specialFolders = [
    ['Escritorio', app.getPath('desktop')],
    ['Descargas', app.getPath('downloads')],
    ['Documentos', app.getPath('documents')],
    ['Imágenes', app.getPath('pictures')],
  ] as const;

  const roots: FileSystemEntry[] = [];
  for (const [name, folderPath] of specialFolders) {
    try {
      await fs.access(folderPath);
      const entry = await entryFromPath(folderPath, 'special');
      roots.push({ ...entry, name });
    } catch {
      continue;
    }
  }

  if (process.platform !== 'win32') {
    const entry = await entryFromPath(path.parse(targetPathRoot()).root, 'drive');
    roots.push({ ...entry, name: 'Disco del sistema' });
    return roots;
  }

  try {
    const command =
      'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,Size | ConvertTo-Json -Compress';
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || '[]');
    const disks = Array.isArray(parsed) ? parsed : [parsed];
    for (const disk of disks) {
      if (![2, 3, 4].includes(Number(disk.DriveType)) || !disk.DeviceID) continue;
      const root = `${disk.DeviceID}\\`;
      const entry = await entryFromPath(root, 'drive');
      const label = String(disk.VolumeName || '').trim();
      roots.push({
        ...entry,
        name: label ? `${label} (${disk.DeviceID})` : driveName(root),
      });
    }
    if (roots.some((entry) => entry.kind === 'drive')) return roots;
  } catch {
    // Drive letters remain available when WMI is disabled.
  }

  await Promise.all(
    Array.from({ length: 26 }, async (_, index) => {
      const root = `${String.fromCharCode(65 + index)}:\\`;
      try {
        const entry = await entryFromPath(root, 'drive');
        roots.push(entry);
      } catch {
        return;
      }
    }),
  );
  return roots;
}

function targetPathRoot(): string {
  return process.platform === 'win32' ? process.cwd().slice(0, 2) : '/';
}

function validateNewName(name: string): string {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Escribe un nombre.');
  if (cleanName === '.' || cleanName === '..') throw new Error('Ese nombre no es válido.');
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(cleanName) || /[. ]$/.test(cleanName)) {
    throw new Error('El nombre contiene caracteres no válidos.');
  }
  const baseName = cleanName.split('.')[0].toUpperCase();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(baseName)) {
    throw new Error('Ese nombre está reservado por Windows.');
  }
  return cleanName;
}

function launchDetached(command: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openTerminal(targetPath: string): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('Abrir terminal solo está disponible en Windows.');
  }
  const stats = await fs.stat(targetPath);
  if (!stats.isDirectory()) throw new Error('Selecciona una carpeta para abrir la terminal.');
  try {
    await launchDetached('wt.exe', ['-d', targetPath], targetPath);
  } catch {
    await launchDetached('powershell.exe', ['-NoExit'], targetPath);
  }
}

function isPathInside(parentPath: string, candidatePath: string): boolean {
  const relative = path.relative(parentPath, candidatePath);
  return relative === '' || (
    !path.isAbsolute(relative) &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`)
  );
}

function protectedDeletionPaths(): { exact: string[]; subtree: string[] } {
  const exact = [app.getPath('home')];
  const subtree = [app.getAppPath(), app.getPath('userData')];
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot;
    if (systemRoot) subtree.push(systemRoot);
    for (const variable of ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramData']) {
      const value = process.env[variable];
      if (value) exact.push(value);
    }
  }
  return { exact, subtree };
}

function pathKey(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Ninguna eliminación puede ejecutarse sobre una unidad completa, sobre la
 * instalación de la app, sus datos ni carpetas críticas del sistema. Las
 * eliminaciones normales siempre pasan por la Papelera y por la confirmación
 * explícita de la interfaz.
 */
function assertSafeDeletionPath(targetPath: string): void {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('La ruta no es válida.');
  }
  if (!path.isAbsolute(targetPath)) {
    throw new Error('Solo se pueden eliminar rutas absolutas.');
  }
  const resolvedPath = path.resolve(targetPath);
  if (resolvedPath === path.parse(resolvedPath).root) {
    throw new Error('No se puede eliminar una unidad completa.');
  }
  const { exact, subtree } = protectedDeletionPaths();
  const resolvedKey = pathKey(resolvedPath);
  for (const protectedPath of exact) {
    if (resolvedKey === pathKey(protectedPath)) {
      throw new Error(`"${resolvedPath}" es una ubicación protegida y no se puede eliminar.`);
    }
  }
  for (const protectedPath of subtree) {
    if (isPathInside(pathKey(protectedPath), resolvedKey)) {
      throw new Error(`"${resolvedPath}" es una ubicación protegida y no se puede eliminar.`);
    }
  }
}

function removeNestedPaths(paths: string[]): string[] {
  const uniquePaths = [...new Set(paths)];
  return uniquePaths.filter(
    (candidate, index) =>
      !uniquePaths.some(
        (other, otherIndex) =>
          otherIndex !== index && isPathInside(other, candidate),
      ),
  );
}

async function captureTreeSignature(targetPath: string): Promise<string> {
  const records: string[] = [];
  const visit = async (currentPath: string, relativePath: string): Promise<void> => {
    const stats = await fs.lstat(currentPath);
    if (stats.isSymbolicLink()) {
      records.push(`L:${relativePath}`);
      return;
    }
    if (stats.isDirectory()) {
      records.push(`D:${relativePath}:${stats.mtimeMs}`);
      const names = await fs.readdir(currentPath);
      for (const name of names.sort((first, second) => first.localeCompare(second))) {
        await visit(path.join(currentPath, name), path.join(relativePath, name));
      }
      return;
    }
    records.push(`F:${relativePath}:${stats.size}:${stats.mtimeMs}`);
  };
  await visit(targetPath, '');
  return records.join('\n');
}

async function assertTreeUnchanged(targetPath: string, signature: string): Promise<void> {
  if (await captureTreeSignature(targetPath) !== signature) {
    throw new Error('El elemento cambió después de la operación. No se puede deshacer de forma segura.');
  }
}

async function ensureDestinationAvailable(destinationPath: string): Promise<void> {
  try {
    await fs.access(destinationPath);
    throw new Error(`Ya existe "${path.basename(destinationPath)}". No se sobrescribirá.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function restoreRecycleBinItem(originalPath: string): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('Restaurar desde la Papelera solo está disponible en Windows.');
  }
  const script = `$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$bin = $shell.Namespace(0xA)
$expectedName = [IO.Path]::GetFileName($env:FILE_WORKSPACE_RECYCLE_PATH)
$expectedParent = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($env:FILE_WORKSPACE_RECYCLE_PATH)).TrimEnd('\\')
$matches = @()
foreach ($item in @($bin.Items())) {
    $deletedFrom = [string]$item.ExtendedProperty('System.Recycle.DeletedFrom')
    if (-not $deletedFrom) { continue }
    try { $deletedFrom = [IO.Path]::GetFullPath($deletedFrom).TrimEnd('\\') } catch { continue }
    if ($item.Name -eq $expectedName -and $deletedFrom -eq $expectedParent) { $matches += $item }
}
if ($matches.Count -eq 0) { throw 'No se encontró el elemento en la Papelera de Windows.' }
$item = $matches | Sort-Object { [datetime]$_.ExtendedProperty('System.Recycle.DateDeleted') } -Descending | Select-Object -First 1
$recyclePath = [string]$item.Path
if (-not $recyclePath -or -not (Test-Path -LiteralPath $recyclePath)) { throw 'Windows no expuso la ubicación física del elemento reciclado.' }
if (Test-Path -LiteralPath $recyclePath -PathType Container) {
    [IO.Directory]::Move($recyclePath, $env:FILE_WORKSPACE_RECYCLE_PATH)
} else {
    [IO.File]::Move($recyclePath, $env:FILE_WORKSPACE_RECYCLE_PATH)
}
$recycleName = [IO.Path]::GetFileName($recyclePath)
if ($recycleName.StartsWith('$R')) {
    $metadataPath = Join-Path ([IO.Path]::GetDirectoryName($recyclePath)) ('$I' + $recycleName.Substring(2))
    if (Test-Path -LiteralPath $metadataPath) { [IO.File]::Delete($metadataPath) }
}
exit 0
`;
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 20000,
      env: { ...process.env, FILE_WORKSPACE_RECYCLE_PATH: originalPath },
    },
  );
}

async function undoLastOperation(): Promise<UndoResult> {
  if (undoing) throw new Error('Ya se está deshaciendo una operación.');
  const record = undoStack.at(-1);
  if (!record) throw new Error('No hay operaciones para deshacer.');
  undoing = true;
  const result: UndoResult = {
    succeeded: [],
    failed: [],
    destinations: {},
    undoState: getUndoState(),
  };
  try {
    for (const action of record.actions) {
      if (action.done) continue;
      try {
        const actionResult = await action.run();
        action.done = true;
        result.succeeded.push(actionResult.message);
        Object.assign(result.destinations, actionResult.destinations ?? {});
      } catch (error) {
        result.failed.push({ path: '', message: errorMessage(error) });
        break;
      }
    }
    if (record.actions.every((action) => action.done)) undoStack.pop();
    result.undoState = getUndoState();
    return result;
  } finally {
    undoing = false;
  }
}

async function moveWithoutOverwrite(sourcePath: string, destinationPath: string): Promise<void> {
  const sameVolume = process.platform === 'win32' &&
    path.parse(sourcePath).root.toLowerCase() === path.parse(destinationPath).root.toLowerCase();
  if (sameVolume) {
    try {
      const script = "$ErrorActionPreference = 'Stop'; if ([System.IO.Directory]::Exists($env:FILE_WORKSPACE_SOURCE)) { [System.IO.Directory]::Move($env:FILE_WORKSPACE_SOURCE, $env:FILE_WORKSPACE_DESTINATION) } else { [System.IO.File]::Move($env:FILE_WORKSPACE_SOURCE, $env:FILE_WORKSPACE_DESTINATION) }";
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        {
          windowsHide: true,
          timeout: 30000,
          env: {
            ...process.env,
            FILE_WORKSPACE_SOURCE: sourcePath,
            FILE_WORKSPACE_DESTINATION: destinationPath,
          },
        },
      );
      return;
    } catch {
      // Copy-and-remove remains no-clobber when the native move is unavailable.
    }
  }

  await fs.cp(sourcePath, destinationPath, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
  });
  await fs.rm(sourcePath, { recursive: true, force: true });
}

async function pasteItems(
  sourcePaths: string[],
  targetDirectory: string,
  operation: ClipboardOperation,
): Promise<OperationResult> {
  const targetStats = await fs.stat(targetDirectory);
  if (!targetStats.isDirectory()) throw new Error('El destino no es una carpeta.');

  const result: OperationResult = { succeeded: [], failed: [], destinations: {} };
  const paths = removeNestedPaths(sourcePaths);
  const undoActions: UndoAction[] = [];

  for (const sourcePath of paths) {
    const destinationPath = path.join(targetDirectory, path.basename(sourcePath));
    try {
      if (sourcePath === destinationPath) {
        result.succeeded.push(sourcePath);
        continue;
      }
      const sourceStats = await fs.stat(sourcePath);
      if (sourceStats.isDirectory() && isPathInside(sourcePath, targetDirectory)) {
        throw new Error('No puedes copiar o mover una carpeta dentro de sí misma.');
      }
      await fs.access(destinationPath).then(
        () => {
          throw new Error(`Ya existe "${path.basename(sourcePath)}" en la carpeta de destino.`);
        },
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        },
      );

      if (operation === 'copy') {
        await fs.cp(sourcePath, destinationPath, {
          recursive: true,
          force: false,
          errorOnExist: true,
          preserveTimestamps: true,
        });
        const signature = await captureTreeSignature(destinationPath);
        undoActions.push({
          done: false,
          run: async () => {
            await assertTreeUnchanged(destinationPath, signature);
            await fs.rm(destinationPath, { recursive: true, force: true });
            return { message: `Se eliminó la copia de "${path.basename(destinationPath)}".` };
          },
        });
      } else {
        await moveWithoutOverwrite(sourcePath, destinationPath);
        undoActions.push({
          done: false,
          run: async () => {
            await ensureDestinationAvailable(sourcePath);
            await moveWithoutOverwrite(destinationPath, sourcePath);
            return {
              message: `"${path.basename(destinationPath)}" volvió a su ubicación original.`,
              destinations: { [destinationPath]: sourcePath },
            };
          },
        });
      }
      result.succeeded.push(sourcePath);
      result.destinations[sourcePath] = destinationPath;
    } catch (error) {
      result.failed.push({ path: sourcePath, message: errorMessage(error) });
    }
  }
  pushUndoRecord(
    `${undoActions.length} elemento(s) ${operation === 'copy' ? 'copiado(s)' : 'movido(s)'}`,
    undoActions,
  );
  return result;
}

async function deleteItems(paths: string[]): Promise<OperationResult> {
  const result: OperationResult = { succeeded: [], failed: [], destinations: {} };
  const undoActions: UndoAction[] = [];
  for (const itemPath of removeNestedPaths(paths)) {
    try {
      assertSafeDeletionPath(itemPath);
      await shell.trashItem(itemPath);
      undoActions.push({
        done: false,
        run: async () => {
          await ensureDestinationAvailable(itemPath);
          await restoreRecycleBinItem(itemPath);
          return { message: `"${path.basename(itemPath)}" se restauró desde la Papelera.` };
        },
      });
      result.succeeded.push(itemPath);
    } catch (error) {
      result.failed.push({ path: itemPath, message: errorMessage(error) });
    }
  }
  pushUndoRecord(`${undoActions.length} elemento(s) enviado(s) a la Papelera`, undoActions);
  return result;
}

async function getPathSegments(targetPath: string): Promise<Breadcrumb[]> {
  if (targetPath === ROOT_PATH) return [{ path: ROOT_PATH, name: 'Este equipo' }];
  const parsed = path.parse(targetPath);
  const segments: Breadcrumb[] = [{ path: ROOT_PATH, name: 'Este equipo' }];
  if (targetPath === parsed.root) {
    segments.push({ path: targetPath, name: driveName(targetPath) });
    return segments;
  }

  let currentPath = parsed.root;
  for (const part of targetPath.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)) {
    currentPath = path.join(currentPath, part);
    segments.push({ path: currentPath, name: part });
  }
  return segments;
}

async function getProperties(paths: string[]): Promise<PathProperties[]> {
  return Promise.all(
    paths.map(async (itemPath) => {
      const stats = await fs.stat(itemPath);
      const kind = stats.isDirectory() ? 'folder' : 'file';
      return {
        path: itemPath,
        name: path.basename(itemPath) || itemPath,
        kind,
        extension: kind === 'file' ? path.extname(itemPath).slice(1).toUpperCase() : '',
        size: stats.size,
        created: stats.birthtime.toISOString(),
        modified: stats.mtime.toISOString(),
        location: path.dirname(itemPath),
      };
    }),
  );
}

async function getThumbnail(targetPath: string): Promise<string | null> {
  const extension = path.extname(targetPath).slice(1).toLowerCase();
  if (!IMAGE_EXTENSIONS.includes(extension)) return null;

  try {
    const stats = await fs.stat(targetPath);
    if (!stats.isFile() || stats.size > maxThumbnailBytes) return null;
    const cacheKey = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
    const cached = thumbnailCache.get(cacheKey);
    if (cached && cached.modifiedMs === stats.mtimeMs && cached.size === stats.size) {
      thumbnailCache.delete(cacheKey);
      thumbnailCache.set(cacheKey, cached);
      return cached.dataUrl;
    }

    const image = nativeImage.createFromPath(targetPath);
    let dataUrl: string | null = null;
    if (!image.isEmpty()) {
      const { width, height } = image.getSize();
      if (width > 0 && height > 0) {
        const scale = Math.min(maxThumbnailEdge / width, maxThumbnailEdge / height, 1);
        const thumbnail = scale === 1
          ? image
          : image.resize({
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            quality: 'good',
          });
        dataUrl = `data:image/png;base64,${thumbnail.toPNG().toString('base64')}`;
      }
    }

    thumbnailCache.delete(cacheKey);
    thumbnailCache.set(cacheKey, { dataUrl, modifiedMs: stats.mtimeMs, size: stats.size });
    if (thumbnailCache.size > maxCachedThumbnails) {
      const oldestKey = thumbnailCache.keys().next().value;
      if (oldestKey) thumbnailCache.delete(oldestKey);
    }
    return dataUrl;
  } catch {
    return null;
  }
}

const MEDIA_DETAILS_SCRIPT = `$ErrorActionPreference = 'Stop'
$raw = [Console]::In.ReadToEnd()
if (-not $raw) { '{}'; exit 0 }
$paths = @($raw | ConvertFrom-Json)
$shell = New-Object -ComObject Shell.Application
$folderCache = @{}
$result = @{}
for ($index = 0; $index -lt $paths.Count; $index++) {
  $targetPath = [string]$paths[$index]
  $directory = [IO.Path]::GetDirectoryName($targetPath)
  $leaf = [IO.Path]::GetFileName($targetPath)
  if (-not $directory) { continue }
  if (-not $folderCache.ContainsKey($directory)) {
    $folder = $null
    for ($attempt = 0; $attempt -lt 3 -and -not $folder; $attempt++) {
      $folder = $shell.Namespace($directory)
      if (-not $folder) { Start-Sleep -Milliseconds 120 }
    }
    $durationIndex = -1
    $dimensionsIndex = -1
    if ($folder) {
      for ($i = 0; $i -lt 400; $i++) {
        $columnName = [string]$folder.GetDetailsOf($null, $i)
        if (-not $columnName) { continue }
        if ($durationIndex -lt 0 -and $columnName -match 'Duraci|Duration|Length|Longitud') { $durationIndex = $i }
        if ($dimensionsIndex -lt 0 -and $columnName -match 'Dimension|Frame width|Frame height') { $dimensionsIndex = $i }
      }
    }
    $folderCache[$directory] = @{ Folder = $folder; Duration = $durationIndex; Dimensions = $dimensionsIndex }
  }
  $cached = $folderCache[$directory]
  if (-not $cached.Folder) { continue }
  $item = $cached.Folder.ParseName($leaf)
  if (-not $item) { continue }
  $duration = ''
  $dimensions = ''
  if ($cached.Duration -ge 0) { $duration = [string]$cached.Folder.GetDetailsOf($item, $cached.Duration) }
  if ($cached.Dimensions -ge 0) { $dimensions = [string]$cached.Folder.GetDetailsOf($item, $cached.Dimensions) }
  $result[[string]$index] = @{ duration = $duration; dimensions = $dimensions }
}
$result | ConvertTo-Json -Compress
`;

function runPowerShellWithInput(script: string, input: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('La consulta de metadatos tardó demasiado.'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `PowerShell terminó con el código ${code}.`));
    });
    child.stdin.end(input);
  });
}

function parseDurationSeconds(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(/(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?/);
  if (!match) return undefined;
  if (match[3] !== undefined) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function parseDimensions(value: unknown): { width: number; height: number } | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function cacheMediaDetails(
  cacheKey: string,
  details: EntryMediaDetails,
  modifiedMs: number,
  size: number,
): void {
  mediaDetailsCache.delete(cacheKey);
  mediaDetailsCache.set(cacheKey, { details, modifiedMs, size });
  if (mediaDetailsCache.size > maxCachedMediaDetails) {
    const oldestKey = mediaDetailsCache.keys().next().value;
    if (oldestKey) mediaDetailsCache.delete(oldestKey);
  }
}

async function readWavDetails(targetPath: string, size: number): Promise<EntryMediaDetails | null> {
  if (size < 44) return null;
  const handle = await fs.open(targetPath, 'r');
  try {
    const riff = Buffer.alloc(12);
    await handle.read(riff, 0, 12, 0);
    if (riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }
    let offset = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (offset + 8 <= size) {
      const header = Buffer.alloc(8);
      await handle.read(header, 0, 8, offset);
      const chunkId = header.toString('ascii', 0, 4);
      const chunkSize = header.readUInt32LE(4);
      if (chunkId === 'fmt ' && chunkSize >= 16) {
        const format = Buffer.alloc(Math.min(chunkSize, 40));
        await handle.read(format, 0, format.length, offset + 8);
        byteRate = format.readUInt32LE(8);
      } else if (chunkId === 'data') {
        dataSize = Math.min(chunkSize, size - offset - 8);
        break;
      }
      const nextOffset = offset + 8 + chunkSize + (chunkSize % 2);
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }
    if (byteRate > 0 && dataSize > 0) {
      return { durationSeconds: dataSize / byteRate };
    }
    return null;
  } finally {
    await handle.close();
  }
}

function parseMp4Moov(moov: Buffer): EntryMediaDetails {
  const details: EntryMediaDetails = {};
  let offset = 0;
  let videoWidth = 0;
  let videoHeight = 0;

  while (offset + 8 <= moov.length) {
    let boxSize = moov.readUInt32BE(offset);
    const boxType = moov.toString('ascii', offset + 4, offset + 8);
    let headerSize = 8;
    if (boxSize === 1) {
      if (offset + 16 > moov.length) break;
      boxSize = Number(moov.readBigUInt64BE(offset + 8));
      headerSize = 16;
    } else if (boxSize === 0) {
      boxSize = moov.length - offset;
    }
    if (boxSize < headerSize || offset + boxSize > moov.length) break;
    const content = moov.subarray(offset + headerSize, offset + boxSize);

    if (boxType === 'mvhd' && content.length >= 20) {
      const version = content[0];
      let timescale = 0;
      let duration = 0;
      if (version === 1 && content.length >= 32) {
        timescale = content.readUInt32BE(20);
        duration = Number(content.readBigUInt64BE(24));
      } else {
        timescale = content.readUInt32BE(12);
        duration = content.readUInt32BE(16);
      }
      if (timescale > 0 && duration > 0) {
        details.durationSeconds = duration / timescale;
      }
    } else if (boxType === 'trak') {
      let childOffset = 0;
      while (childOffset + 8 <= content.length) {
        let childSize = content.readUInt32BE(childOffset);
        const childType = content.toString('ascii', childOffset + 4, childOffset + 8);
        let childHeaderSize = 8;
        if (childSize === 1) {
          if (childOffset + 16 > content.length) break;
          childSize = Number(content.readBigUInt64BE(childOffset + 8));
          childHeaderSize = 16;
        } else if (childSize === 0) {
          childSize = content.length - childOffset;
        }
        if (childSize < childHeaderSize || childOffset + childSize > content.length) break;
        if (childType === 'tkhd') {
          const track = content.subarray(childOffset + childHeaderSize, childOffset + childSize);
          const version = track[0];
          const widthOffset = version === 1 ? 88 : 76;
          const heightOffset = version === 1 ? 92 : 80;
          if (track.length >= heightOffset + 4) {
            const width = Math.round(track.readUInt32BE(widthOffset) / 65536);
            const height = Math.round(track.readUInt32BE(heightOffset) / 65536);
            if (width > 0 && height > 0) {
              videoWidth = Math.max(videoWidth, width);
              videoHeight = Math.max(videoHeight, height);
            }
          }
        }
        childOffset += childSize;
      }
    }
    offset += boxSize;
  }

  if (videoWidth > 0 && videoHeight > 0) {
    details.width = videoWidth;
    details.height = videoHeight;
  }
  return details;
}

async function readMp4Details(targetPath: string, size: number): Promise<EntryMediaDetails | null> {
  const handle = await fs.open(targetPath, 'r');
  try {
    let offset = 0;
    while (offset + 8 <= size) {
      const header = Buffer.alloc(16);
      await handle.read(header, 0, Math.min(16, size - offset), offset);
      let boxSize = header.readUInt32BE(0);
      const boxType = header.toString('ascii', 4, 8);
      let headerSize = 8;
      if (boxSize === 1) {
        if (offset + 16 > size) return null;
        boxSize = Number(header.readBigUInt64BE(8));
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = size - offset;
      }
      if (boxSize < headerSize || boxSize > size - offset) return null;
      if (boxType === 'moov') {
        const moovSize = Math.min(boxSize - headerSize, 32 * 1024 * 1024);
        if (moovSize <= 0) return null;
        const moov = Buffer.alloc(moovSize);
        await handle.read(moov, 0, moovSize, offset + headerSize);
        const details = parseMp4Moov(moov);
        return Object.keys(details).length > 0 ? details : null;
      }
      offset += boxSize;
    }
    return null;
  } finally {
    await handle.close();
  }
}

async function getMediaDetails(paths: string[]): Promise<Record<string, EntryMediaDetails>> {
  const result: Record<string, EntryMediaDetails> = {};
  if (!Array.isArray(paths)) return result;
  const uniquePaths = Array.from(new Set(
    paths.filter((item): item is string => typeof item === 'string' && item.length > 0),
  )).slice(0, 300);
  const pending: { path: string; ext: string; modifiedMs: number; size: number }[] = [];

  for (const targetPath of uniquePaths) {
    const extension = path.extname(targetPath).slice(1).toLowerCase();
    if (!MEDIA_EXTENSIONS.includes(extension) && !IMAGE_EXTENSIONS.includes(extension)) continue;
    try {
      const stats = await fs.stat(targetPath);
      if (!stats.isFile()) continue;
      const cacheKey = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
      const cached = mediaDetailsCache.get(cacheKey);
      if (cached && cached.modifiedMs === stats.mtimeMs && cached.size === stats.size) {
        result[targetPath] = cached.details;
        continue;
      }
      pending.push({ path: targetPath, ext: extension, modifiedMs: stats.mtimeMs, size: stats.size });
    } catch {
      // Archivos borrados o inaccesibles: se omiten.
    }
  }

  const shellPending: typeof pending = [];
  for (const item of pending) {
    if (item.ext === 'wav' && item.size <= maxThumbnailBytes) {
      try {
        const details = await readWavDetails(item.path, item.size);
        if (details) {
          result[item.path] = details;
          const cacheKey = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
          cacheMediaDetails(cacheKey, details, item.modifiedMs, item.size);
          continue;
        }
      } catch {
        // Se intentará con las propiedades de Windows.
      }
    }
    if (MP4_EXTENSIONS.includes(item.ext) && item.size <= maxThumbnailBytes) {
      try {
        const details = await readMp4Details(item.path, item.size);
        if (details) {
          result[item.path] = details;
          const cacheKey = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
          cacheMediaDetails(cacheKey, details, item.modifiedMs, item.size);
          continue;
        }
      } catch {
        // Se intentará con las propiedades de Windows.
      }
    }
    if (IMAGE_EXTENSIONS.includes(item.ext) && item.size <= maxThumbnailBytes) {
      try {
        const image = nativeImage.createFromPath(item.path);
        const { width, height } = image.getSize();
        if (!image.isEmpty() && width > 0 && height > 0) {
          const details: EntryMediaDetails = { width, height };
          result[item.path] = details;
          const cacheKey = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
          cacheMediaDetails(cacheKey, details, item.modifiedMs, item.size);
          continue;
        }
      } catch {
        // Se intentará con las propiedades de Windows.
      }
    }
    shellPending.push(item);
  }

  if (shellPending.length && process.platform === 'win32') {
    try {
      const raw = await runPowerShellWithInput(
        MEDIA_DETAILS_SCRIPT,
        JSON.stringify(shellPending.map((item) => item.path)),
        20000,
      );
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, '') || '{}') as Record<string, {
        duration?: unknown;
        dimensions?: unknown;
      }>;
      for (let index = 0; index < shellPending.length; index += 1) {
        const item = shellPending[index];
        const rawDetails = parsed[String(index)];
        const details: EntryMediaDetails = {};
        if (rawDetails) {
          const duration = parseDurationSeconds(rawDetails.duration);
          if (duration !== undefined) details.durationSeconds = duration;
          const dimensions = parseDimensions(rawDetails.dimensions);
          if (dimensions) {
            details.width = dimensions.width;
            details.height = dimensions.height;
          }
        }
        result[item.path] = details;
        const cacheKey = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
        if (Object.keys(details).length > 0) {
          cacheMediaDetails(cacheKey, details, item.modifiedMs, item.size);
        } else {
          mediaDetailsCache.delete(cacheKey);
        }
      }
    } catch {
      // Sin metadatos extendidos; las columnas se muestran vacías.
    }
  }

  return result;
}

async function getFilePreview(targetPath: string): Promise<FilePreview> {
  try {
    const stats = await fs.stat(targetPath);
    if (!stats.isFile()) {
      return { kind: 'unavailable', message: 'Selecciona un archivo para ver su contenido.' };
    }
    const extension = path.extname(targetPath).slice(1).toLowerCase();
    const cacheKey = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
    const cached = previewCache.get(cacheKey);
    if (cached && cached.modifiedMs === stats.mtimeMs && cached.size === stats.size) {
      previewCache.delete(cacheKey);
      previewCache.set(cacheKey, cached);
      return cached.preview;
    }

    let preview: FilePreview;
    if (IMAGE_EXTENSIONS.includes(extension)) {
      if (stats.size > maxThumbnailBytes) {
        preview = { kind: 'unavailable', message: 'La imagen es demasiado grande para mostrar una vista previa.' };
      } else {
        const image = nativeImage.createFromPath(targetPath);
        const { width, height } = image.getSize();
        if (image.isEmpty() || width <= 0 || height <= 0) {
          preview = { kind: 'unavailable', message: 'No se pudo leer esta imagen.' };
        } else {
          const scale = Math.min(maxPreviewEdge / width, maxPreviewEdge / height, 1);
          const resized = scale === 1
            ? image
            : image.resize({
              width: Math.max(1, Math.round(width * scale)),
              height: Math.max(1, Math.round(height * scale)),
              quality: 'good',
            });
          const size = resized.getSize();
          preview = {
            kind: 'image',
            dataUrl: `data:image/png;base64,${resized.toPNG().toString('base64')}`,
            width: size.width,
            height: size.height,
          };
        }
      }
    } else if (DOCUMENT_PREVIEW_EXTENSIONS.includes(extension)) {
      if (stats.size > maxDocumentPreviewBytes) {
        preview = { kind: 'unavailable', message: 'El documento es demasiado grande para extraer su texto en la vista previa.' };
      } else {
        const data = await fs.readFile(targetPath);
        const extracted = extractDocumentText(data, extension);
        if (!extracted) {
          preview = { kind: 'unavailable', message: 'No se pudo leer el contenido de este documento.' };
        } else if (!extracted.text) {
          preview = { kind: 'unavailable', message: 'El documento no contiene texto que se pueda mostrar.' };
        } else {
          preview = {
            kind: 'text',
            content: extracted.text,
            truncated: extracted.truncated,
            note: 'Texto extraído del documento sin formato. Ábrelo con su aplicación para ver el diseño original.',
          };
        }
      }
    } else if (textPreviewExtensions.has(extension)) {
      const handle = await fs.open(targetPath, 'r');
      try {
        const length = Math.min(stats.size, maxPreviewBytes);
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        const content = buffer.subarray(0, bytesRead).toString('utf8');
        preview = content.includes('\u0000')
          ? { kind: 'unavailable', message: 'Este archivo no contiene texto compatible.' }
          : { kind: 'text', content, truncated: stats.size > maxPreviewBytes };
      } finally {
        await handle.close();
      }
    } else {
      preview = { kind: 'unavailable', message: 'Vista previa no disponible para este tipo de archivo.' };
    }

    previewCache.delete(cacheKey);
    previewCache.set(cacheKey, { preview, modifiedMs: stats.mtimeMs, size: stats.size });
    if (previewCache.size > maxCachedPreviews) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey) previewCache.delete(oldestKey);
    }
    return preview;
  } catch (error) {
    return { kind: 'unavailable', message: errorMessage(error) };
  }
}

async function tryShowNativeProperties(targetPath: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await fs.access(targetPath);
    const nativeHandle = mainWindow?.getNativeWindowHandle();
    const parentHandle = nativeHandle && nativeHandle.length >= 8
      ? nativeHandle.readBigUInt64LE(0).toString(16)
      : nativeHandle?.readUInt32LE(0).toString(16) ?? '0';
    const script = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class FileWorkspaceNativeProperties {
    private const uint ShopFilePath = 2;
    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool SHObjectProperties(IntPtr hwnd, uint objectType, [MarshalAs(UnmanagedType.LPWStr)] string objectName, [MarshalAs(UnmanagedType.LPWStr)] string propertyPage);
    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
    public static bool Show(IntPtr hwnd, string objectPath) {
        return SHObjectProperties(hwnd, ShopFilePath, objectPath, null);
    }
    private static IntPtr FindVisibleWindow(string titlePart) {
        IntPtr target = IntPtr.Zero;
        EnumWindows((hwnd, lParam) => {
            if (!IsWindowVisible(hwnd)) return true;
            var title = new StringBuilder(512);
            GetWindowText(hwnd, title, title.Capacity);
            if (title.ToString().IndexOf(titlePart, StringComparison.OrdinalIgnoreCase) < 0) return true;
            target = hwnd;
            return false;
        }, IntPtr.Zero);
        return target;
    }
    public static bool WaitForWindow(string titlePart) {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline) {
            if (FindVisibleWindow(titlePart) != IntPtr.Zero) return true;
            Thread.Sleep(100);
        }
        return false;
    }
    public static void WaitForClose(string titlePart) {
        while (FindVisibleWindow(titlePart) != IntPtr.Zero) Thread.Sleep(100);
    }
}
'@
[Console]::Out.WriteLine('FILE_WORKSPACE_NATIVE_PROPERTIES_READY')
$shown = [FileWorkspaceNativeProperties]::Show([IntPtr]::new([Convert]::ToInt64($env:FILE_WORKSPACE_PARENT_HANDLE, 16)), $env:FILE_WORKSPACE_PROPERTIES_PATH)
if (-not $shown) { exit 1 }
$itemName = [IO.Path]::GetFileName($env:FILE_WORKSPACE_PROPERTIES_PATH)
if (-not [FileWorkspaceNativeProperties]::WaitForWindow($itemName)) { exit 2 }
[Console]::Out.WriteLine('FILE_WORKSPACE_NATIVE_PROPERTIES_OPEN')
[FileWorkspaceNativeProperties]::WaitForClose($itemName)
`;
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      let ready = false;
      let readinessTimeout: NodeJS.Timeout | undefined;
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: {
          ...process.env,
          FILE_WORKSPACE_PARENT_HANDLE: parentHandle,
          FILE_WORKSPACE_PROPERTIES_PATH: targetPath,
        },
      });
      const finish = (success: boolean) => {
        if (settled) return;
        settled = true;
        if (readinessTimeout) clearTimeout(readinessTimeout);
        if (success) {
          child.unref();
          child.stdout?.destroy();
        }
        resolve(success);
      };
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        if (settled) return;
        if (chunk.includes('FILE_WORKSPACE_NATIVE_PROPERTIES_OPEN')) {
          finish(true);
          return;
        }
        if (ready || !chunk.includes('FILE_WORKSPACE_NATIVE_PROPERTIES_READY')) return;
        ready = true;
        readinessTimeout = setTimeout(() => finish(true), 2000);
        readinessTimeout.unref();
      });
      child.once('error', () => finish(false));
      child.once('close', (code) => finish(code === 0));
    });
  } catch {
    return false;
  }
}

async function searchDirectory(
  targetPath: string,
  query: string,
  isCancelled: () => boolean,
): Promise<FileSystemEntry[]> {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (normalizedQuery.length < 2) return [];

  const startStats = await fs.stat(targetPath);
  if (!startStats.isDirectory()) {
    return path.basename(targetPath).toLocaleLowerCase().includes(normalizedQuery)
      ? [await entryFromPath(targetPath)]
      : [];
  }

  const results: FileSystemEntry[] = [];
  const queue: Array<{ path: string; depth: number }> = [{ path: targetPath, depth: 0 }];
  const visited = new Set<string>([await fs.realpath(targetPath)]);
  let scanned = 0;
  while (queue.length && results.length < 300 && scanned < 20000 && !isCancelled()) {
    const current = queue.shift()!;
    let entries: FileSystemEntry[];
    try {
      entries = await readDirectory(current.path);
    } catch {
      continue;
    }
    for (const entry of entries) {
      scanned += 1;
      if (isCancelled()) return results;
      if (entry.name.toLocaleLowerCase().includes(normalizedQuery)) results.push(entry);
      if (entry.kind === 'folder' && current.depth < 12 && queue.length < 5000) {
        try {
          const linkStats = await fs.lstat(entry.path);
          if (linkStats.isSymbolicLink()) continue;
          const realPath = await fs.realpath(entry.path);
          if (visited.has(realPath)) continue;
          visited.add(realPath);
          queue.push({ path: entry.path, depth: current.depth + 1 });
        } catch {
          continue;
        }
      }
      if (results.length >= 300 || scanned >= 20000) break;
    }
  }
  return results;
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

interface ContentTextCacheEntry {
  modifiedMs: number;
  size: number;
  text: string | null;
}

const contentTextCache = new Map<string, ContentTextCacheEntry>();

async function readSearchableText(entry: FileSystemEntry): Promise<string | null> {
  if (entry.kind !== 'file') return null;
  const extension = entry.extension.toLowerCase();
  if (!isContentSearchExtension(extension)) return null;

  const key = process.platform === 'win32' ? entry.path.toLowerCase() : entry.path;
  const modifiedMs = new Date(entry.modified).getTime();
  const cached = contentTextCache.get(key);
  if (cached && cached.modifiedMs === modifiedMs && cached.size === entry.size) {
    contentTextCache.delete(key);
    contentTextCache.set(key, cached);
    return cached.text;
  }

  let text: string | null = null;
  try {
    if (textPreviewExtensions.has(extension)) {
      if (entry.size <= maxContentSearchBytes) {
        const handle = await fs.open(entry.path, 'r');
        try {
          const length = Math.min(entry.size, maxContentSearchBytes);
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, 0);
          const content = buffer.subarray(0, bytesRead).toString('utf8');
          text = content.includes('\u0000') ? null : content;
        } finally {
          await handle.close();
        }
      }
    } else if (DOCUMENT_PREVIEW_EXTENSIONS.includes(extension)) {
      if (entry.size <= maxContentDocumentBytes) {
        const buffer = await fs.readFile(entry.path);
        text = extractDocumentText(buffer, extension)?.text ?? null;
      }
    }
  } catch {
    text = null;
  }

  contentTextCache.delete(key);
  contentTextCache.set(key, { modifiedMs, size: entry.size, text });
  if (contentTextCache.size > maxCachedContentTexts) {
    const oldestKey = contentTextCache.keys().next().value;
    if (oldestKey) contentTextCache.delete(oldestKey);
  }
  return text;
}

function matchesContent(text: string, terms: string[]): boolean {
  const haystack = normalizeSearchText(text);
  return terms.every((term) => haystack.includes(term));
}

function globalSearchCutoff(modified: GlobalSearchFilters['modified']): number {
  if (modified === 'any') return 0;
  const date = new Date();
  if (modified === 'today') date.setHours(0, 0, 0, 0);
  else date.setDate(date.getDate() - (modified === '7days' ? 7 : 30));
  return date.getTime();
}

function matchesGlobalFilters(
  entry: FileSystemEntry,
  filters: GlobalSearchFilters,
  extensions: string[],
  cutoff: number,
): boolean {
  if (filters.kind === 'folders' && entry.kind === 'file') return false;
  if (filters.kind === 'files' && entry.kind !== 'file') return false;
  if (filters.kind === 'documents' && (entry.kind !== 'file' || !documentExtensions.has(entry.extension))) return false;
  if (filters.kind === 'images' && (entry.kind !== 'file' || !IMAGE_EXTENSIONS.includes(entry.extension))) return false;
  if (extensions.length && (entry.kind !== 'file' || !extensions.includes(entry.extension))) return false;
  if (cutoff && new Date(entry.modified).getTime() < cutoff) return false;
  return true;
}

function shouldSkipGlobalDirectory(name: string): boolean {
  return ['windows', '$recycle.bin', 'system volume information', 'node_modules', '.git']
    .includes(normalizeSearchText(name));
}

function sortGlobalResults(entries: FileSystemEntry[]): FileSystemEntry[] {
  return entries.sort((first, second) => {
    const firstIsFolder = first.kind !== 'file';
    const secondIsFolder = second.kind !== 'file';
    if (firstIsFolder !== secondIsFolder) return firstIsFolder ? -1 : 1;
    return first.name.localeCompare(second.name, 'es', { numeric: true });
  });
}

async function searchGlobal(
  query: string,
  filters: GlobalSearchFilters,
  shortcuts: WorkspaceShortcut[],
  isCancelled: () => boolean,
  priorityPath?: string,
): Promise<GlobalSearchResult> {
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  const result: GlobalSearchResult = {
    entries: [],
    scanned: 0,
    truncated: false,
    errors: 0,
    cancelled: false,
    contentLimitReached: false,
  };
  if (terms.length < 1 || terms.join('').length < 2) return result;
  const extensions = filters.extensions
    .split(/[\s,]+/)
    .map((extension) => extension.replace(/^\./, '').toLocaleLowerCase())
    .filter(Boolean);
  const cutoff = globalSearchCutoff(filters.modified);
  const matchesQuery = (entry: FileSystemEntry, extraText = '') => {
    const searchable = normalizeSearchText(`${entry.name} ${entry.path} ${extraText}`);
    return terms.every((term) => searchable.includes(term));
  };
  const seen = new Set<string>();
  const addResult = (entry: FileSystemEntry, matchedInContent = false) => {
    const key = process.platform === 'win32' ? entry.path.toLowerCase() : entry.path;
    if (seen.has(key)) return;
    seen.add(key);
    result.entries.push(matchedInContent ? { ...entry, matchedInContent: true } : entry);
    if (result.entries.length >= maxGlobalResults) result.truncated = true;
  };

  const contentState = {
    files: 0,
    deadline: Date.now() + maxContentSearchMilliseconds,
  };
  const contentBudgetExhausted = () =>
    contentState.files >= maxContentFilesPerSearch || Date.now() > contentState.deadline;

  const evaluateEntry = async (
    entry: FileSystemEntry,
    extraText = '',
  ): Promise<'name' | 'content' | null> => {
    if (!matchesGlobalFilters(entry, filters, extensions, cutoff)) return null;
    if (matchesQuery(entry, extraText)) return 'name';
    if (!filters.content || entry.kind !== 'file') return null;
    if (!isContentSearchExtension(entry.extension)) return null;
    if (contentBudgetExhausted() || isCancelled()) {
      result.contentLimitReached = true;
      return null;
    }
    contentState.files += 1;
    const text = await readSearchableText(entry);
    return text !== null && matchesContent(text, terms) ? 'content' : null;
  };

  if (filters.scope === 'workspace') {
    for (const shortcut of shortcuts) {
      if (isCancelled()) {
        result.cancelled = true;
        break;
      }
      result.scanned += 1;
      try {
        const entry = await entryFromPath(shortcut.targetPath);
        const match = await evaluateEntry(entry, shortcut.name);
        if (match) addResult(entry, match === 'content');
      } catch {
        result.errors += 1;
      }
      if (result.truncated) break;
    }
    result.entries = sortGlobalResults(result.entries);
    return result;
  }

  const startedAt = Date.now();
  let roots: FileSystemEntry[];
  try {
    roots = await listRoots();
  } catch (error) {
    result.errors += 1;
    result.entries = [];
    return result;
  }
  const driveRoots = roots.filter((entry) => entry.kind === 'drive');
  const searchRoots = driveRoots.length ? driveRoots : roots;
  const visited = new Set<string>();
  const budgetReached = () =>
    result.scanned >= maxGlobalScanned || Date.now() - startedAt >= maxGlobalMilliseconds;
  const canContinue = () =>
    !result.truncated && !result.cancelled && !budgetReached() && !isCancelled();

  const searchRoot = async (root: FileSystemEntry) => {
    const queue: Array<{ entry: FileSystemEntry; depth: number }> = [{ entry: root, depth: 0 }];
    let queueIndex = 0;
    while (queueIndex < queue.length && canContinue()) {
      if (isCancelled()) {
        result.cancelled = true;
        return;
      }
      const current = queue[queueIndex];
      queueIndex += 1;
      result.scanned += 1;
      const currentMatch = await evaluateEntry(current.entry);
      if (currentMatch) addResult(current.entry, currentMatch === 'content');
      if (current.entry.kind === 'file' || !canContinue()) continue;
      if (current.depth > 0 && shouldSkipGlobalDirectory(current.entry.name)) continue;

      try {
        const realPath = await fs.realpath(current.entry.path);
        const realKey = process.platform === 'win32' ? realPath.toLowerCase() : realPath;
        if (visited.has(realKey)) continue;
        visited.add(realKey);
        const entries = await readDirectory(current.entry.path);
        for (const entry of entries) {
          if (!canContinue()) break;
          result.scanned += 1;
          if (entry.kind === 'folder' && shouldSkipGlobalDirectory(entry.name)) continue;
          if (entry.kind !== 'file' && current.depth < 20) {
            queue.push({ entry, depth: current.depth + 1 });
          } else {
            const match = await evaluateEntry(entry);
            if (match) addResult(entry, match === 'content');
          }
        }
      } catch {
        result.errors += 1;
      }
    }
  };

  if (priorityPath && priorityPath !== ROOT_PATH) {
    try {
      await searchRoot(await entryFromPath(priorityPath));
    } catch {
      result.errors += 1;
    }
  }
  if (canContinue()) await Promise.all(searchRoots.map(searchRoot));
  if (!result.cancelled && !result.truncated && budgetReached()) result.truncated = true;
  result.entries = sortGlobalResults(result.entries);
  return result;
}

function workspaceFilePath(): string {
  return path.join(app.getPath('userData'), 'workspaces.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeWorkspaceNode(value: unknown): WorkspaceNode | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  if (value.type === 'shortcut') {
    if (typeof value.targetPath !== 'string' || (value.targetKind !== 'file' && value.targetKind !== 'folder')) return null;
    return {
      id: value.id,
      type: 'shortcut',
      name: value.name,
      targetPath: value.targetPath,
      targetKind: value.targetKind,
      addedAt: typeof value.addedAt === 'string' ? value.addedAt : '',
    };
  }
  if (value.type === 'group') {
    return {
      id: value.id,
      type: 'group',
      name: value.name,
      expanded: value.expanded !== false,
      children: Array.isArray(value.children)
        ? value.children.flatMap((child) => {
          const node = sanitizeWorkspaceNode(child);
          return node ? [node] : [];
        })
        : [],
    };
  }
  return null;
}

function sanitizeGlobalSearchFilters(value: unknown): GlobalSearchFilters {
  const record = isRecord(value) ? value : {};
  const kind = ['all', 'folders', 'files', 'documents', 'images'].includes(String(record.kind))
    ? record.kind as GlobalSearchFilters['kind']
    : 'all';
  const modified = ['any', 'today', '7days', '30days'].includes(String(record.modified))
    ? record.modified as GlobalSearchFilters['modified']
    : 'any';
  return {
    scope: record.scope === 'workspace' ? 'workspace' : 'computer',
    kind,
    extensions: typeof record.extensions === 'string' ? record.extensions.slice(0, 500) : '',
    modified,
    content: record.content === true,
  };
}

function sanitizeSavedSearch(value: unknown): SavedSearch | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return {
    id: value.id,
    name: value.name.slice(0, 80),
    query: typeof value.query === 'string' ? value.query.slice(0, 300) : '',
    filters: sanitizeGlobalSearchFilters(value.filters),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
}

function sanitizePathMetadata(value: unknown): PathMetadata | null {
  if (!isRecord(value)) return null;
  const tags = Array.isArray(value.tags)
    ? [...new Set(value.tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim().slice(0, WORKSPACE_LIMITS.tagLength))
      .filter(Boolean)
      .map((tag) => tag.toLowerCase()))].slice(0, WORKSPACE_LIMITS.tagsPerPath)
    : [];
  return {
    tags,
    note: typeof value.note === 'string' ? value.note.slice(0, WORKSPACE_LIMITS.noteLength) : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
  };
}

function sanitizeRecentEntry(value: unknown): RecentEntry | null {
  if (!isRecord(value) || typeof value.path !== 'string' || typeof value.name !== 'string') return null;
  if (value.kind !== 'file' && value.kind !== 'folder') return null;
  return {
    path: value.path,
    name: value.name.slice(0, 260),
    kind: value.kind,
    extension: typeof value.extension === 'string' ? value.extension.slice(0, 20).toLowerCase() : '',
    openedAt: typeof value.openedAt === 'string' ? value.openedAt : '',
  };
}

function sanitizeWorkspace(value: unknown): Workspace | null {
  if (!isRecord(value) || value.type !== 'workspace' || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const sanitizeSearches = (items: unknown): SavedSearch[] => {
    if (!Array.isArray(items)) return [];
    const seen = new Set<string>();
    return items.flatMap((item) => {
      const search = sanitizeSavedSearch(item);
      if (!search || seen.has(search.id)) return [];
      seen.add(search.id);
      return [search];
    }).slice(0, WORKSPACE_LIMITS.savedSearches);
  };
  // Las colecciones antiguas eran búsquedas fijadas en la barra lateral. Se
  // migran a búsquedas guardadas para no perderlas al eliminar esa sección.
  const savedSearches: SavedSearch[] = [];
  const savedSearchIds = new Set<string>();
  for (const search of [
    ...sanitizeSearches(value.savedSearches),
    ...sanitizeSearches(value.smartCollections),
  ]) {
    if (savedSearchIds.has(search.id)) continue;
    savedSearchIds.add(search.id);
    savedSearches.push(search);
    if (savedSearches.length >= WORKSPACE_LIMITS.savedSearches) break;
  }
  const pathMetadata: Record<string, PathMetadata> = {};
  if (isRecord(value.pathMetadata)) {
    for (const [rawPath, rawMetadata] of Object.entries(value.pathMetadata).slice(0, WORKSPACE_LIMITS.pathMetadata)) {
      const key = normalizeWorkspacePath(rawPath);
      const metadata = sanitizePathMetadata(rawMetadata);
      if (key && metadata) pathMetadata[key] = metadata;
    }
  }
  const recentPaths = new Set<string>();
  const recents = Array.isArray(value.recents)
    ? value.recents.flatMap((item) => {
      const recent = sanitizeRecentEntry(item);
      if (!recent) return [];
      const key = normalizeWorkspacePath(recent.path);
      if (recentPaths.has(key)) return [];
      recentPaths.add(key);
      return [recent];
    }).slice(0, WORKSPACE_LIMITS.recents)
    : [];
  return {
    id: value.id,
    type: 'workspace',
    name: value.name.slice(0, 80),
    expanded: value.expanded !== false,
    children: Array.isArray(value.children)
      ? value.children.flatMap((child) => {
        const node = sanitizeWorkspaceNode(child);
        return node ? [node] : [];
      })
      : [],
    savedSearches,
    pathMetadata,
    recents,
  };
}

function sanitizeBrowserTab(value: unknown): PersistedBrowserTab | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.path !== 'string') return null;
  const history = Array.isArray(value.history)
    ? value.history.filter((item): item is string => typeof item === 'string')
    : [];
  if (!history.length) return null;
  const requestedIndex = typeof value.historyIndex === 'number' && Number.isInteger(value.historyIndex)
    ? value.historyIndex
    : history.length - 1;
  const view = value.view === 'grid' || value.view === 'list' || value.view === 'details' ? value.view : 'details';
  const sortKey = value.sortKey === 'name' || value.sortKey === 'modified' || value.sortKey === 'type' ||
    value.sortKey === 'size' || value.sortKey === 'created' || value.sortKey === 'dimensions' ||
    value.sortKey === 'duration' || value.sortKey === 'path'
    ? value.sortKey
    : 'name';
  const detailColumns: DetailColumn[] = [];
  if (Array.isArray(value.detailColumns)) {
    for (const column of value.detailColumns) {
      if (DETAIL_COLUMN_KEYS.includes(column as DetailColumn) && !detailColumns.includes(column as DetailColumn)) {
        detailColumns.push(column as DetailColumn);
      }
    }
  } else {
    detailColumns.push(...DEFAULT_DETAIL_COLUMNS);
  }
  const detailColumnWidths: DetailColumnWidths = { ...DEFAULT_DETAIL_COLUMN_WIDTHS };
  if (isRecord(value.detailColumnWidths)) {
    for (const key of ['name', ...DETAIL_COLUMN_KEYS] as DetailColumnKey[]) {
      const width = value.detailColumnWidths[key];
      if (typeof width === 'number' && Number.isFinite(width)) {
        detailColumnWidths[key] = Math.max(
          DETAIL_COLUMN_MIN_WIDTH,
          Math.min(DETAIL_COLUMN_MAX_WIDTH, Math.round(width)),
        );
      }
    }
  }
  return {
    id: value.id,
    path: value.path,
    history,
    historyIndex: Math.max(0, Math.min(requestedIndex, history.length - 1)),
    view,
    showThumbnails: value.showThumbnails !== false,
    sortKey,
    sortAscending: value.sortAscending !== false,
    detailColumns,
    detailColumnWidths,
    search: typeof value.search === 'string' ? value.search : '',
  };
}

function sanitizeBrowserSession(value: unknown): PersistedBrowserSession | null {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return null;
  const tabs = value.tabs.flatMap((tab) => {
    const sanitized = sanitizeBrowserTab(tab);
    return sanitized ? [sanitized] : [];
  });
  if (!tabs.length) return null;
  return {
    tabs,
    activeTabId: typeof value.activeTabId === 'string' && tabs.some((tab) => tab.id === value.activeTabId)
      ? value.activeTabId
      : tabs[0].id,
  };
}

function sanitizeWorkspaceState(value: unknown): WorkspaceState {
  const record = isRecord(value) ? value : {};
  const rawWorkspaces = Array.isArray(value)
    ? value
    : Array.isArray(record.workspaces)
      ? record.workspaces
      : [];
  const workspaces = rawWorkspaces.flatMap((workspace) => {
    const sanitized = sanitizeWorkspace(workspace);
    return sanitized ? [sanitized] : [];
  });
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  const sessions: Record<string, PersistedBrowserSession> = {};
  if (isRecord(record.sessions)) {
    for (const [workspaceId, sessionValue] of Object.entries(record.sessions)) {
      if (!workspaceIds.has(workspaceId)) continue;
      const session = sanitizeBrowserSession(sessionValue);
      if (session) sessions[workspaceId] = session;
    }
  }
  const storedActiveId = typeof record.activeWorkspaceId === 'string' ? record.activeWorkspaceId : null;
  return {
    version: 2,
    activeWorkspaceId: storedActiveId && workspaceIds.has(storedActiveId)
      ? storedActiveId
      : workspaces[0]?.id ?? null,
    workspaces,
    sessions,
  };
}

async function getWorkspaceState(): Promise<WorkspaceState> {
  try {
    const content = await fs.readFile(workspaceFilePath(), 'utf8');
    return sanitizeWorkspaceState(JSON.parse(content));
  } catch {
    return { version: 2, activeWorkspaceId: null, workspaces: [], sessions: {} };
  }
}

async function saveWorkspaceState(state: WorkspaceState): Promise<void> {
  const filePath = workspaceFilePath();
  const temporaryPath = `${filePath}.tmp`;
  const sanitizedState = sanitizeWorkspaceState(state);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(temporaryPath, JSON.stringify(sanitizedState), 'utf8');
  await fs.rename(temporaryPath, filePath);
}

function isTrustedUrl(url: string): boolean {
  if (devServerUrl) return url === devServerUrl || url.startsWith(`${devServerUrl}/`);
  return url === productionUrl;
}

function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return event.senderFrame !== null && isTrustedUrl(event.senderFrame.url);
}

function secureHandle(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('Solicitud no autorizada.');
    return listener(event, ...args);
  });
}

function secureOn(channel: string, listener: (event: IpcMainEvent) => void): void {
  ipcMain.on(channel, (event) => {
    if (isTrustedSender(event)) listener(event);
  });
}

function registerIpc(): void {
  secureHandle('fs:roots', listRoots);
  secureHandle('fs:list', (_event, targetPath: string) =>
    targetPath === ROOT_PATH ? listRoots() : readDirectory(targetPath),
  );
  secureHandle('fs:search', (_event, targetPath: string, query: string) => {
    const generation = ++searchGeneration;
    return searchDirectory(
      targetPath,
      typeof query === 'string' ? query.slice(0, 300) : '',
      () => generation !== searchGeneration,
    );
  });
  secureHandle('fs:search-global', (_event, query: string, filters: GlobalSearchFilters, shortcuts: WorkspaceShortcut[], priorityPath?: string) => {
    const generation = ++globalSearchGeneration;
    return searchGlobal(
      typeof query === 'string' ? query.slice(0, 300) : '',
      sanitizeGlobalSearchFilters(filters),
      Array.isArray(shortcuts) ? shortcuts : [],
      () => generation !== globalSearchGeneration,
      typeof priorityPath === 'string' ? priorityPath : undefined,
    );
  });
  secureHandle('fs:search-global-cancel', () => {
    globalSearchGeneration += 1;
  });
  secureHandle('fs:segments', (_event, targetPath: string) => getPathSegments(targetPath));
  secureHandle('fs:parent', (_event, targetPath: string) => {
    if (targetPath === ROOT_PATH) return null;
    const parsed = path.parse(targetPath);
    return targetPath === parsed.root ? ROOT_PATH : path.dirname(targetPath);
  });
  secureHandle('fs:info', (_event, targetPath: string) => entryFromPath(targetPath));
  secureHandle('fs:directory-size', (_event, targetPath: string, refresh?: boolean) => calculateDirectorySize(targetPath, refresh));
  secureHandle('fs:properties', (_event, paths: string[]) => getProperties(paths));
  secureHandle('fs:thumbnail', (_event, targetPath: string) => getThumbnail(targetPath));
  secureHandle('fs:media-details', (_event, paths: string[]) => getMediaDetails(paths));
  secureHandle('fs:preview', (_event, targetPath: string) => getFilePreview(targetPath));
  secureHandle('fs:native-properties', (_event, targetPath: string) => tryShowNativeProperties(targetPath));
  secureHandle('fs:open', (_event, targetPath: string) => shell.openPath(targetPath));
  secureHandle('app:open-external', (_event, url: string) => {
    if (url !== 'https://github.com/sandorclavijo/workspace-files') throw new Error('External URL not allowed.');
    return shell.openExternal(url);
  });
  secureHandle('fs:reveal', async (_event, targetPath: string) => {
    if (typeof targetPath !== 'string' || !targetPath || targetPath === ROOT_PATH) return;
    const resolved = path.resolve(targetPath);
    let isDirectory = false;
    try {
      isDirectory = (await fs.stat(resolved)).isDirectory();
    } catch {
      return;
    }
    // Para carpetas, abrir directamente su contenido; showItemInFolder las
    // mostraría seleccionadas dentro de la carpeta padre.
    if (isDirectory) {
      const error = await shell.openPath(resolved);
      if (error) throw new Error(error);
      return;
    }
    shell.showItemInFolder(resolved);
  });
  secureHandle('fs:open-terminal', (_event, targetPath: string) => openTerminal(targetPath));
  secureHandle('fs:open-with', async (_event, targetPath: string) => {
    const options = {
      title: 'Abrir con',
      properties: ['openFile' as const],
      filters: [
        { name: 'Aplicaciones', extensions: ['exe', 'com'] },
        { name: 'Todos los archivos', extensions: ['*'] },
      ],
    };
    const selection = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (selection.canceled || !selection.filePaths[0]) return false;
    const executable = selection.filePaths[0];
    if (!['.exe', '.com'].includes(path.extname(executable).toLowerCase())) {
      throw new Error('Selecciona un archivo ejecutable .exe o .com.');
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(executable, [targetPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    return true;
  });
  secureHandle('fs:create-folder', async (_event, parentPath: string, name: string) => {
    const folderPath = path.join(parentPath, validateNewName(name));
    await fs.mkdir(folderPath);
    const signature = await captureTreeSignature(folderPath);
    pushUndoRecord(`Nueva carpeta "${path.basename(folderPath)}"`, [{
      done: false,
      run: async () => {
        await assertTreeUnchanged(folderPath, signature);
        await fs.rm(folderPath, { recursive: true, force: true });
        return { message: `Se eliminó la carpeta "${path.basename(folderPath)}".` };
      },
    }]);
    return folderPath;
  });
  secureHandle('fs:create-file', async (_event, parentPath: string, name: string, kind: NewFileKind) => {
    const parentStats = await fs.stat(parentPath);
    if (!parentStats.isDirectory()) throw new Error('El destino no es una carpeta.');
    const fileType = NEW_FILE_TYPES.find((item) => item.kind === kind);
    if (!fileType) throw new Error('Tipo de archivo no compatible.');
    const cleanName = validateNewName(name);
    const suffix = `.${fileType.extension}`;
    const baseName = cleanName.toLowerCase().endsWith(suffix)
      ? cleanName.slice(0, -suffix.length)
      : cleanName;
    const filePath = path.join(parentPath, `${validateNewName(baseName)}${suffix}`);
    try {
      await fs.writeFile(filePath, createFileTemplate(kind), { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`Ya existe un archivo llamado "${path.basename(filePath)}".`);
      }
      throw error;
    }
    const signature = await captureTreeSignature(filePath);
    pushUndoRecord(`Nuevo archivo "${path.basename(filePath)}"`, [{
      done: false,
      run: async () => {
        await assertTreeUnchanged(filePath, signature);
        await fs.rm(filePath, { force: true });
        return { message: `Se eliminó el archivo "${path.basename(filePath)}".` };
      },
    }]);
    return filePath;
  });
  secureHandle('fs:rename', async (_event, itemPath: string, name: string) => {
    const newName = validateNewName(name);
    if (newName === path.basename(itemPath)) return;
    const destinationPath = path.join(path.dirname(itemPath), newName);
    try {
      await fs.access(destinationPath);
      throw new Error(`Ya existe un elemento llamado "${newName}".`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await moveWithoutOverwrite(itemPath, destinationPath);
    pushUndoRecord(`Renombrar "${path.basename(itemPath)}"`, [{
      done: false,
      run: async () => {
        await ensureDestinationAvailable(itemPath);
        await moveWithoutOverwrite(destinationPath, itemPath);
        return {
          message: `"${path.basename(destinationPath)}" recuperó su nombre original.`,
          destinations: { [destinationPath]: itemPath },
        };
      },
    }]);
    return destinationPath;
  });
  secureHandle('fs:paste', (_event, paths: string[], targetDirectory: string, operation: ClipboardOperation) =>
    pasteItems(paths, targetDirectory, operation),
  );
  secureHandle('fs:delete', (_event, paths: string[]) =>
    deleteItems(Array.isArray(paths) ? paths.filter((itemPath) => typeof itemPath === 'string') : []),
  );
  secureHandle('fs:undo-state', () => getUndoState());
  secureHandle('fs:undo', () => undoLastOperation());
  secureHandle('workspace:get', getWorkspaceState);
  secureHandle('workspace:save', (_event, state: WorkspaceState) => {
    workspaceSaveQueue = workspaceSaveQueue
      .catch(() => undefined)
      .then(() => saveWorkspaceState(state));
    return workspaceSaveQueue;
  });
  secureOn('window:minimize', () => mainWindow?.minimize());
  secureOn('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  secureOn('window:close', () => mainWindow?.close());
  secureOn('window:flush-complete', () => {
    if (!mainWindow) return;
    flushing = true;
    mainWindow.close();
  });
}

async function createWindow(): Promise<void> {
  flushing = false;
  const windowIcon = app.isPackaged
    ? path.join(process.resourcesPath, 'build', 'icon.ico')
    : path.join(here, '../../build/icon.ico');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1050,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: '#f3f3f3',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
    },
  });

  const windowSession = mainWindow.webContents.session;
  windowSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  windowSession.setPermissionCheckHandler(() => false);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault();
  });

  mainWindow.on('close', (event) => {
    if (flushing) return;
    event.preventDefault();
    mainWindow?.webContents.send('app:flush-workspaces');
    flushTimeout = setTimeout(() => {
      flushing = true;
      mainWindow?.close();
    }, 4000);
    flushTimeout.unref();
  });
  mainWindow.once('closed', () => {
    if (flushTimeout) clearTimeout(flushTimeout);
    flushTimeout = null;
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  if (devServerUrl) await mainWindow.loadURL(devServerUrl);
  else await mainWindow.loadFile(path.join(here, '../../dist/index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    app.on('web-contents-created', (_event, contents) => {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-attach-webview', (event) => event.preventDefault());
      contents.on('will-navigate', (event, url) => {
        if (!isTrustedUrl(url)) event.preventDefault();
      });
    });
    registerIpc();
    await createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

export const ROOT_PATH = 'file-workspace://this-pc';
export const WORKSPACE_LIMITS = {
  savedSearches: 50,
  recents: 30,
  pathMetadata: 500,
  tagsPerPath: 12,
  tagLength: 32,
  noteLength: 2000,
} as const;
export const IMAGE_EXTENSIONS: readonly string[] = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'tif', 'tiff',
];

export type NewFileKind =
  | 'txt'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'pdf'
  | 'rtf'
  | 'csv'
  | 'html'
  | 'md'
  | 'py'
  | 'json';

export interface NewFileType {
  kind: NewFileKind;
  label: string;
  extension: string;
  defaultName: string;
}

export const NEW_FILE_TYPES: readonly NewFileType[] = [
  { kind: 'txt', label: 'Documento de texto', extension: 'txt', defaultName: 'Nuevo documento de texto' },
  { kind: 'docx', label: 'Documento de Word', extension: 'docx', defaultName: 'Nuevo documento de Word' },
  { kind: 'xlsx', label: 'Libro de Excel', extension: 'xlsx', defaultName: 'Nuevo libro de Excel' },
  { kind: 'pptx', label: 'Presentación de PowerPoint', extension: 'pptx', defaultName: 'Nueva presentación de PowerPoint' },
  { kind: 'pdf', label: 'Documento PDF', extension: 'pdf', defaultName: 'Nuevo documento PDF' },
  { kind: 'rtf', label: 'Archivo RTF', extension: 'rtf', defaultName: 'Nuevo documento RTF' },
  { kind: 'csv', label: 'Archivo CSV', extension: 'csv', defaultName: 'Nuevo archivo CSV' },
  { kind: 'html', label: 'Página web HTML', extension: 'html', defaultName: 'Nueva página web' },
  { kind: 'md', label: 'Documento Markdown', extension: 'md', defaultName: 'Nuevo documento Markdown' },
  { kind: 'py', label: 'Archivo de Python', extension: 'py', defaultName: 'Nuevo script de Python' },
  { kind: 'json', label: 'Archivo JSON', extension: 'json', defaultName: 'Nuevo archivo JSON' },
];

export type ViewMode = 'grid' | 'list' | 'details';
export type FileSortKey = 'name' | 'modified' | 'type' | 'size' | 'created' | 'dimensions' | 'duration' | 'path';
export const DETAIL_COLUMN_KEYS = ['modified', 'type', 'size', 'created', 'dimensions', 'duration', 'path'] as const;
export type DetailColumn = typeof DETAIL_COLUMN_KEYS[number];
export type DetailColumnKey = 'name' | DetailColumn;
export type DetailColumnWidths = Record<DetailColumnKey, number>;
export const DEFAULT_DETAIL_COLUMNS: DetailColumn[] = ['modified', 'type', 'size'];
export const DEFAULT_DETAIL_COLUMN_WIDTHS: DetailColumnWidths = {
  name: 300,
  modified: 165,
  type: 130,
  size: 90,
  created: 165,
  dimensions: 120,
  duration: 100,
  path: 280,
};
export const DETAIL_COLUMN_MIN_WIDTH = 70;
export const DETAIL_COLUMN_MAX_WIDTH = 900;
export const VIDEO_EXTENSIONS: readonly string[] = [
  'mp4', 'm4v', 'mov', 'avi', 'wmv', 'mkv', 'webm', 'flv', 'mpg', 'mpeg', '3gp', 'ts', 'm2ts',
];
export const AUDIO_EXTENSIONS: readonly string[] = [
  'mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'wma', 'aiff', 'aif', 'ape', 'mid', 'midi',
];
export const MEDIA_EXTENSIONS: readonly string[] = [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS];
export type EntryKind = 'drive' | 'special' | 'folder' | 'file';
export type TargetKind = 'file' | 'folder';
export type ClipboardOperation = 'copy' | 'cut';

export interface FileSystemEntry {
  path: string;
  name: string;
  kind: EntryKind;
  extension: string;
  size: number;
  modified: string;
  created: string;
  /** Solo lo usa la búsqueda global cuando la coincidencia fue dentro del archivo. */
  matchedInContent?: boolean;
}

export interface Breadcrumb {
  path: string;
  name: string;
}

export interface PathProperties {
  path: string;
  name: string;
  kind: TargetKind;
  extension: string;
  size: number;
  created: string;
  modified: string;
  location: string;
}

export interface OperationFailure {
  path: string;
  message: string;
}

export interface OperationResult {
  succeeded: string[];
  failed: OperationFailure[];
  destinations: Record<string, string>;
}

export interface UndoState {
  available: boolean;
  label: string | null;
  count: number;
}

export interface UndoResult extends OperationResult {
  undoState: UndoState;
}

export type FilePreview =
  | { kind: 'text'; content: string; truncated: boolean; note?: string }
  | { kind: 'image'; dataUrl: string; width: number; height: number }
  | { kind: 'unavailable'; message: string };

export type GlobalSearchScope = 'computer' | 'workspace';
export type GlobalSearchKind = 'all' | 'folders' | 'files' | 'documents' | 'images';
export type GlobalSearchModified = 'any' | 'today' | '7days' | '30days';

export interface GlobalSearchFilters {
  scope: GlobalSearchScope;
  kind: GlobalSearchKind;
  extensions: string;
  modified: GlobalSearchModified;
  /** Busca también dentro del contenido de archivos de texto y documentos. */
  content: boolean;
}

export interface GlobalSearchResult {
  entries: FileSystemEntry[];
  scanned: number;
  truncated: boolean;
  errors: number;
  cancelled: boolean;
  /** La búsqueda por contenido alcanzó su límite de tiempo o de archivos. */
  contentLimitReached: boolean;
}

export interface WorkspaceShortcut {
  id: string;
  type: 'shortcut';
  name: string;
  targetPath: string;
  targetKind: TargetKind;
  addedAt: string;
}

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  filters: GlobalSearchFilters;
  createdAt: string;
}

export interface PathMetadata {
  tags: string[];
  note: string;
  updatedAt: string;
}

export interface RecentEntry {
  path: string;
  name: string;
  kind: TargetKind;
  extension: string;
  openedAt: string;
}

export interface WorkspaceGroup {
  id: string;
  type: 'group';
  name: string;
  expanded: boolean;
  children: WorkspaceNode[];
}

export type WorkspaceNode = WorkspaceGroup | WorkspaceShortcut;

export interface Workspace {
  id: string;
  type: 'workspace';
  name: string;
  expanded: boolean;
  children: WorkspaceNode[];
  savedSearches: SavedSearch[];
  pathMetadata: Record<string, PathMetadata>;
  recents: RecentEntry[];
}

export interface PersistedBrowserTab {
  id: string;
  path: string;
  history: string[];
  historyIndex: number;
  view: ViewMode;
  showThumbnails: boolean;
  sortKey: FileSortKey;
  sortAscending: boolean;
  detailColumns: DetailColumn[];
  detailColumnWidths: DetailColumnWidths;
  search: string;
}

export interface PersistedBrowserSession {
  tabs: PersistedBrowserTab[];
  activeTabId: string;
}

export interface WorkspaceState {
  version: 2;
  activeWorkspaceId: string | null;
  workspaces: Workspace[];
  sessions: Record<string, PersistedBrowserSession>;
}

export function normalizeWorkspacePath(value: string): string {
  const normalized = value.trim().replace(/\//g, '\\');
  const withoutTrailingSlash = normalized.length > 3 ? normalized.replace(/\\+$/, '') : normalized;
  return withoutTrailingSlash.toLowerCase();
}

export interface EntryMediaDetails {
  width?: number;
  height?: number;
  durationSeconds?: number;
}

export interface ElectronAPI {
  listRoots(): Promise<FileSystemEntry[]>;
  listDirectory(path: string): Promise<FileSystemEntry[]>;
  searchDirectory(path: string, query: string): Promise<FileSystemEntry[]>;
  searchGlobal(query: string, filters: GlobalSearchFilters, shortcuts: WorkspaceShortcut[], priorityPath?: string): Promise<GlobalSearchResult>;
  cancelGlobalSearch(): Promise<void>;
  getPathSegments(path: string): Promise<Breadcrumb[]>;
  getParentPath(path: string): Promise<string | null>;
  getFileInfo(path: string): Promise<FileSystemEntry>;
  getDirectorySize(path: string, refresh?: boolean): Promise<number>;
  getProperties(paths: string[]): Promise<PathProperties[]>;
  getThumbnail(path: string): Promise<string | null>;
  getMediaDetails(paths: string[]): Promise<Record<string, EntryMediaDetails>>;
  getPreview(path: string): Promise<FilePreview>;
  tryShowNativeProperties(path: string): Promise<boolean>;
  openPath(path: string): Promise<string>;
  openExternal(url: string): Promise<void>;
  revealPath(path: string): Promise<void>;
  openTerminal(path: string): Promise<void>;
  openWith(path: string): Promise<boolean>;
  createFolder(parentPath: string, name: string): Promise<string>;
  createFile(parentPath: string, name: string, kind: NewFileKind): Promise<string>;
  renamePath(path: string, name: string): Promise<string>;
  paste(paths: string[], targetDirectory: string, operation: ClipboardOperation): Promise<OperationResult>;
  deletePaths(paths: string[]): Promise<OperationResult>;
  getUndoState(): Promise<UndoState>;
  undoLastOperation(): Promise<UndoResult>;
  getWorkspaceState(): Promise<WorkspaceState>;
  saveWorkspaceState(state: WorkspaceState): Promise<void>;
  onFlushRequest(callback: () => void): () => void;
  confirmFlush(): void;
  getDroppedPath(file: File): string;
  minimizeWindow(): void;
  maximizeWindow(): void;
  closeWindow(): void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

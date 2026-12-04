import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bookmark,
  Braces,
  Clipboard,
  ClipboardPaste,
  Clock3,
  Command,
  Copy,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FileType2,
  FolderOpen,
  FolderPlus,
  FolderKanban,
  Globe2,
  Grid2X2,
  Image as ImageIcon,
  Info,
  Link2,
  List,
  Paintbrush,
  PanelRight,
  Pencil,
  Presentation,
  RefreshCw,
  Scissors,
  Search,
  SquareTerminal,
  Table2,
  Tag,
  Trash2,
  Undo2,
  Unlink,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  DEFAULT_DETAIL_COLUMNS,
  DEFAULT_DETAIL_COLUMN_WIDTHS,
  DETAIL_COLUMN_MAX_WIDTH,
  DETAIL_COLUMN_MIN_WIDTH,
  IMAGE_EXTENSIONS,
  MEDIA_EXTENSIONS,
  NEW_FILE_TYPES,
  ROOT_PATH,
  VIDEO_EXTENSIONS,
  WORKSPACE_LIMITS,
  normalizeWorkspacePath,
  type Breadcrumb,
  type ClipboardOperation,
  type DetailColumn,
  type DetailColumnKey,
  type DetailColumnWidths,
  type ElectronAPI,
  type EntryMediaDetails,
  type FileSortKey,
  type FileSystemEntry,
  type GlobalSearchFilters,
  type NewFileKind,
  type NewFileType,
  type OperationResult,
  type PathMetadata,
  type PathProperties,
  type PersistedBrowserSession,
  type RecentEntry,
  type SavedSearch,
  type UndoState,
  type ViewMode,
  type Workspace,
  type WorkspaceState,
  type WorkspaceGroup,
  type WorkspaceNode,
  type WorkspaceShortcut,
} from '../shared/types';
import { ContextMenu, type ContextMenuItem } from './components/ContextMenu';
import { CommandPalette, type CommandPaletteItem } from './components/CommandPalette';
import { FileView } from './components/FileView';
import { GlobalSearchDialog } from './components/GlobalSearchDialog';
import { MetadataDialog } from './components/MetadataDialog';
import { ConfirmDialog, NameDialog, PropertiesDialog } from './components/Modal';
import { NavigationSidebar } from './components/NavigationSidebar';
import { PreviewPane } from './components/PreviewPane';
import { TitleBar } from './components/TitleBar';
import { WorkspacePanel } from './components/WorkspacePanel';
import { formatBytes, pathDisplayName } from './lib/format';
import logoUrl from './assets/file-workspace-logo.png';
import {
  createDefaultWorkspace,
  insertIntoContainer,
  locateContainer,
  locateNode,
  nodeContains,
  removeWorkspaceNode,
  updateWorkspaceNode,
} from './lib/workspace';

const newFileIcons: Record<NewFileKind, LucideIcon> = {
  txt: FileText,
  docx: FileText,
  xlsx: FileSpreadsheet,
  pptx: Presentation,
  pdf: FileType2,
  rtf: FileText,
  csv: FileSpreadsheet,
  html: FileCode2,
  md: FileText,
  py: FileCode2,
  json: Braces,
};

interface BrowserTab {
  id: string;
  path: string;
  history: string[];
  historyIndex: number;
  entries: FileSystemEntry[];
  view: ViewMode;
  showThumbnails: boolean;
  sortKey: FileSortKey;
  sortAscending: boolean;
  detailColumns: DetailColumn[];
  detailColumnWidths: DetailColumnWidths;
  search: string;
  selectedPaths: string[];
  loading: boolean;
  error: string | null;
}

interface BrowserSession {
  tabs: BrowserTab[];
  activeTabId: string;
}

interface ClipboardState {
  paths: string[];
  operation: ClipboardOperation;
}

type FileContextMenu = {
  kind: 'file';
  x: number;
  y: number;
  paths: string[];
  entry: FileSystemEntry;
};

type WorkspaceContextMenu = {
  kind: 'workspace';
  x: number;
  y: number;
  nodeId: string;
};

type FolderContextMenu = {
  kind: 'folder';
  x: number;
  y: number;
};

type ContextMenuState = FileContextMenu | WorkspaceContextMenu | FolderContextMenu;

type NameAction =
  | 'new-workspace'
  | 'new-group'
  | 'rename-workspace'
  | 'create-folder'
  | 'create-file'
  | 'rename-file';

type DialogState =
  | {
      kind: 'name';
      action: NameAction;
      title: string;
      description?: string;
      initialValue?: string;
      confirmLabel?: string;
      nodeId?: string;
      parentId?: string;
      path?: string;
      targetPath?: string;
      fileType?: NewFileType;
    }
  | {
      kind: 'confirm';
      title: string;
      description: string;
      confirmLabel: string;
      danger?: boolean;
      onConfirm: () => void | Promise<void>;
    }
  | {
      kind: 'properties';
      title: string;
      properties: PathProperties[];
    }
  | {
      kind: 'global-search';
      initialQuery?: string;
      initialFilters?: GlobalSearchFilters;
    }
  | {
      kind: 'metadata';
      path: string;
      name: string;
    }
  | {
      kind: 'command-palette';
    }
  | null;

interface ToastState {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

function createBrowserTab(): BrowserTab {
  return {
    id: crypto.randomUUID(),
    path: ROOT_PATH,
    history: [ROOT_PATH],
    historyIndex: 0,
    entries: [],
    view: 'details',
    showThumbnails: true,
    sortKey: 'name',
    sortAscending: true,
    detailColumns: [...DEFAULT_DETAIL_COLUMNS],
    detailColumnWidths: { ...DEFAULT_DETAIL_COLUMN_WIDTHS },
    search: '',
    selectedPaths: [],
    loading: true,
    error: null,
  };
}

function createBrowserSession(): BrowserSession {
  const tab = createBrowserTab();
  return { tabs: [tab], activeTabId: tab.id };
}

function remapBrowserSession(session: BrowserSession, destinations: Record<string, string>): BrowserSession {
  return {
    ...session,
    tabs: session.tabs.map((tab) => ({
      ...tab,
      path: remapPath(tab.path, destinations),
      history: tab.history.map((itemPath) => remapPath(itemPath, destinations)),
      entries: tab.entries.map((entry) => ({ ...entry, path: remapPath(entry.path, destinations) })),
      selectedPaths: tab.selectedPaths.map((itemPath) => remapPath(itemPath, destinations)),
    })),
  };
}

function serializeBrowserSession(session: BrowserSession): PersistedBrowserSession {
  return {
    activeTabId: session.activeTabId,
    tabs: session.tabs.map((tab) => ({
      id: tab.id,
      path: tab.path,
      history: tab.history,
      historyIndex: tab.historyIndex,
      view: tab.view,
      showThumbnails: tab.showThumbnails,
      sortKey: tab.sortKey,
      sortAscending: tab.sortAscending,
      detailColumns: tab.detailColumns,
      detailColumnWidths: tab.detailColumnWidths,
      search: tab.search,
    })),
  };
}

function restoreBrowserSession(session: PersistedBrowserSession): BrowserSession {
  const tabs = session.tabs.map((tab) => ({
    ...tab,
    entries: [],
    selectedPaths: [],
    loading: true,
    error: null,
  }));
  return {
    tabs,
    activeTabId: tabs.some((tab) => tab.id === session.activeTabId)
      ? session.activeTabId
      : tabs[0].id,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

function remapPath(itemPath: string, destinations: Record<string, string>): string {
  const normalizedPath = itemPath.toLowerCase();
  const mappings = Object.entries(destinations).sort(([first], [second]) => second.length - first.length);
  for (const [source, destination] of mappings) {
    const normalizedSource = source.toLowerCase();
    if (normalizedPath === normalizedSource) return destination;
    if (normalizedPath.startsWith(`${normalizedSource}\\`) || normalizedPath.startsWith(`${normalizedSource}/`)) {
      return destination + itemPath.slice(source.length);
    }
  }
  return itemPath;
}

function remapWorkspaceNodes(nodes: WorkspaceNode[], destinations: Record<string, string>): WorkspaceNode[] {
  return nodes.map((node) => {
    if (node.type === 'shortcut') {
      const targetPath = remapPath(node.targetPath, destinations);
      return {
        ...node,
        targetPath,
        name: targetPath !== node.targetPath && node.name === pathDisplayName(node.targetPath)
          ? pathDisplayName(targetPath)
          : node.name,
      };
    }
    return { ...node, children: remapWorkspaceNodes(node.children, destinations) };
  });
}

function remapPathMetadata(
  metadata: Record<string, PathMetadata>,
  destinations: Record<string, string>,
): Record<string, PathMetadata> {
  return Object.fromEntries(Object.entries(metadata).map(([itemPath, value]) => [
    normalizeWorkspacePath(remapPath(itemPath, destinations)),
    value,
  ]));
}

function remapRecents(recents: RecentEntry[], destinations: Record<string, string>): RecentEntry[] {
  const remapped = recents.map((recent) => {
    const nextPath = remapPath(recent.path, destinations);
    return {
      ...recent,
      path: nextPath,
      name: nextPath !== recent.path && recent.name === pathDisplayName(recent.path)
        ? pathDisplayName(nextPath)
        : recent.name,
    };
  });
  return [...new Map(remapped.map((recent) => [normalizeWorkspacePath(recent.path), recent])).values()]
    .slice(0, WORKSPACE_LIMITS.recents);
}

function collectWorkspaceShortcuts(nodes: WorkspaceNode[]): WorkspaceShortcut[] {
  return nodes.flatMap((node) => node.type === 'shortcut'
    ? [node]
    : collectWorkspaceShortcuts(node.children));
}

export default function App() {
  const api = window.electronAPI as ElectronAPI;
  const [initialSession] = useState<BrowserSession>(createBrowserSession);
  const [sessions, setSessions] = useState<Record<string, BrowserSession>>({});
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const [roots, setRoots] = useState<FileSystemEntry[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([
    { path: ROOT_PATH, name: 'Este equipo' },
  ]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspacesReady, setWorkspacesReady] = useState(false);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const [undoState, setUndoState] = useState<UndoState>({ available: false, label: null, count: 0 });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mediaDetails, setMediaDetails] = useState<Record<string, EntryMediaDetails>>({});
  const [directorySizes, setDirectorySizes] = useState<Record<string, number>>({});
  const [directorySizesLoading, setDirectorySizesLoading] = useState<Record<string, boolean>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const [editingAddress, setEditingAddress] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appName, setAppName] = useState(() => localStorage.getItem('workspace-files-app-name') || 'Workspace Files');
  const [language, setLanguage] = useState<'es' | 'en'>(() => {
    const saved = localStorage.getItem('workspace-files-language');
    if (saved === 'es' || saved === 'en') return saved;
    return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
  });
  const [shortcuts, setShortcuts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('workspace-files-shortcuts') || '{"search":"Ctrl+Shift+F","palette":"Ctrl+P","newTab":"Ctrl+T"}') as Record<string, string>; } catch { return { search: 'Ctrl+Shift+F', palette: 'Ctrl+P', newTab: 'Ctrl+T' }; }
  });
  const [darkMode, setDarkMode] = useState(() => {
    const savedTheme = localStorage.getItem('workspace-files-theme');
    if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    localStorage.setItem('workspace-files-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);
  useEffect(() => localStorage.setItem('workspace-files-app-name', appName), [appName]);
  useEffect(() => localStorage.setItem('workspace-files-language', language), [language]);
  useEffect(() => localStorage.setItem('workspace-files-shortcuts', JSON.stringify(shortcuts)), [shortcuts]);
  const [addressDraft, setAddressDraft] = useState('');
  const loadVersions = useRef<Record<string, number>>({});
  const lastSelectedPath = useRef<string | null>(null);
  const typeAheadQuery = useRef('');
  const typeAheadTimestamp = useRef(0);
  const typeAheadContext = useRef('');

  const activeSession = (activeWorkspaceId ? sessions[activeWorkspaceId] : undefined) ?? initialSession;
  const { tabs, activeTabId } = activeSession;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const searchActive = activeTab.search.trim().length > 0;
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
  const previewEntry = activeTab.selectedPaths.length === 1
    ? activeTab.entries.find((entry) => entry.path === activeTab.selectedPaths[0]) ?? null
    : null;
  const workspaceShortcuts = useMemo(
    () => collectWorkspaceShortcuts(activeWorkspace?.children ?? []),
    [activeWorkspace?.children],
  );
  const persistedState = useMemo<WorkspaceState>(() => ({
    version: 2,
    activeWorkspaceId,
    workspaces,
    sessions: Object.fromEntries(
      Object.entries(sessions).map(([workspaceId, session]) => [workspaceId, serializeBrowserSession(session)]),
    ),
  }), [activeWorkspaceId, sessions, workspaces]);
  const serializedWorkspaceState = JSON.stringify(persistedState);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4200);
  }, []);

  const refreshUndoState = useCallback(async () => {
    try {
      setUndoState(await api.getUndoState());
    } catch {
      setUndoState({ available: false, label: null, count: 0 });
    }
  }, [api]);

  useEffect(() => {
    void refreshUndoState();
  }, [refreshUndoState]);

  const captureWorkspaceState = useCallback((): WorkspaceState => ({
    version: 2,
    activeWorkspaceId: activeWorkspaceIdRef.current,
    workspaces: workspacesRef.current,
    sessions: Object.fromEntries(
      Object.entries(sessionsRef.current).map(([workspaceId, session]) => [workspaceId, serializeBrowserSession(session)]),
    ),
  }), []);

  const updateTab = useCallback((workspaceId: string, id: string, update: Partial<BrowserTab>) => {
    setSessions((current) => {
      const session = current[workspaceId];
      if (!session) return current;
      return {
        ...current,
        [workspaceId]: {
          ...session,
          tabs: session.tabs.map((tab) => (tab.id === id ? { ...tab, ...update } : tab)),
        },
      };
    });
  }, []);

  const updateActiveTab = useCallback((update: Partial<BrowserTab>) => {
    if (activeWorkspaceId) updateTab(activeWorkspaceId, activeTab.id, update);
  }, [activeTab.id, activeWorkspaceId, updateTab]);

  const updateActiveWorkspace = useCallback((updater: (workspace: Workspace) => Workspace) => {
    const workspaceId = activeWorkspaceIdRef.current;
    if (!workspaceId) return;
    setWorkspaces((current) => current.map((workspace) =>
      workspace.id === workspaceId ? updater(workspace) : workspace,
    ));
  }, []);

  const recordRecent = useCallback((itemPath: string, name: string, kind: RecentEntry['kind'], extension = '') => {
    if (!itemPath || itemPath === ROOT_PATH) return;
    const workspaceId = activeWorkspaceIdRef.current;
    if (!workspaceId) return;
    const key = normalizeWorkspacePath(itemPath);
    const recent: RecentEntry = { path: itemPath, name, kind, extension, openedAt: new Date().toISOString() };
    setWorkspaces((current) => current.map((workspace) => workspace.id === workspaceId
      ? {
        ...workspace,
        recents: [recent, ...workspace.recents.filter((item) => normalizeWorkspacePath(item.path) !== key)]
          .slice(0, WORKSPACE_LIMITS.recents),
      }
      : workspace));
  }, []);

  const removeRecent = useCallback((itemPath: string) => {
    const workspaceId = activeWorkspaceIdRef.current;
    if (!workspaceId) return;
    const key = normalizeWorkspacePath(itemPath);
    setWorkspaces((current) => current.map((workspace) => workspace.id === workspaceId
      ? { ...workspace, recents: workspace.recents.filter((item) => normalizeWorkspacePath(item.path) !== key) }
      : workspace));
  }, []);

  const savePathMetadata = useCallback((itemPath: string, tags: string[], note: string) => {
    const key = normalizeWorkspacePath(itemPath);
    const cleanTags = [...new Set(tags
      .map((tag) => tag.trim().toLowerCase().slice(0, WORKSPACE_LIMITS.tagLength))
      .filter(Boolean))].slice(0, WORKSPACE_LIMITS.tagsPerPath);
    const cleanNote = note.trim().slice(0, WORKSPACE_LIMITS.noteLength);
    updateActiveWorkspace((workspace) => {
      const pathMetadata = { ...workspace.pathMetadata };
      if (!cleanTags.length && !cleanNote) {
        delete pathMetadata[key];
      } else {
        pathMetadata[key] = { tags: cleanTags, note: cleanNote, updatedAt: new Date().toISOString() };
        const entries = Object.entries(pathMetadata);
        if (entries.length > WORKSPACE_LIMITS.pathMetadata) {
          const oldest = entries
            .sort((first, second) => Date.parse(first[1].updatedAt) - Date.parse(second[1].updatedAt))
            .slice(0, entries.length - WORKSPACE_LIMITS.pathMetadata);
          for (const [oldPath] of oldest) delete pathMetadata[oldPath];
        }
      }
      return { ...workspace, pathMetadata };
    });
  }, [updateActiveWorkspace]);

  const saveSearch = useCallback((
    name: string,
    query: string,
    filters: GlobalSearchFilters,
  ) => {
    const cleanName = name.trim().slice(0, 80) || 'Nueva búsqueda';
    const search: SavedSearch = {
      id: crypto.randomUUID(),
      name: cleanName,
      query: query.trim().slice(0, 300),
      filters: { ...filters },
      createdAt: new Date().toISOString(),
    };
    updateActiveWorkspace((workspace) => ({
      ...workspace,
      savedSearches: [search, ...workspace.savedSearches].slice(0, WORKSPACE_LIMITS.savedSearches),
    }));
    showToast('Búsqueda guardada.', 'success');
  }, [showToast, updateActiveWorkspace]);

  const deleteSearch = useCallback((id: string) => {
    updateActiveWorkspace((workspace) => ({
      ...workspace,
      savedSearches: workspace.savedSearches.filter((item) => item.id !== id),
    }));
  }, [updateActiveWorkspace]);

  const applyPathMappings = useCallback((destinations: Record<string, string>) => {
    if (!Object.keys(destinations).length) return;
    setWorkspaces((current) => current.map((workspace) => ({
      ...workspace,
      children: remapWorkspaceNodes(workspace.children, destinations),
      pathMetadata: remapPathMetadata(workspace.pathMetadata, destinations),
      recents: remapRecents(workspace.recents, destinations),
    })));
    setClipboard((current) => current
      ? { ...current, paths: current.paths.map((itemPath) => remapPath(itemPath, destinations)) }
      : null);
    setSessions((current) => Object.fromEntries(
      Object.entries(current).map(([workspaceId, session]) => [workspaceId, remapBrowserSession(session, destinations)]),
    ));
    if (lastSelectedPath.current) {
      lastSelectedPath.current = remapPath(lastSelectedPath.current, destinations);
    }
  }, []);

  useEffect(() => {
    api.listRoots().then(setRoots).catch((error: unknown) => showToast(errorMessage(error), 'error'));
  }, [api, showToast]);

  useEffect(() => {
    let mounted = true;
    api.getWorkspaceState().then((storedState) => {
      if (!mounted) return;
      const initialWorkspaces = storedState.workspaces.length
        ? storedState.workspaces
        : [createDefaultWorkspace()];
      setWorkspaces(initialWorkspaces);
      setSessions(Object.fromEntries(initialWorkspaces.map((workspace) => [
        workspace.id,
        storedState.sessions[workspace.id]
          ? restoreBrowserSession(storedState.sessions[workspace.id])
          : createBrowserSession(),
      ])));
      const storedActiveId = storedState.activeWorkspaceId;
      setActiveWorkspaceId(storedActiveId && initialWorkspaces.some((workspace) => workspace.id === storedActiveId)
        ? storedActiveId
        : initialWorkspaces[0].id);
      setWorkspacesReady(true);
    });
    return () => {
      mounted = false;
    };
  }, [api]);

  useEffect(() => {
    if (!workspacesReady) return;
    const timeout = window.setTimeout(() => {
      api.saveWorkspaceState(persistedState).catch((error: unknown) => showToast(errorMessage(error), 'error'));
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [api, showToast, serializedWorkspaceState, workspacesReady]);

  useEffect(() => {
    return api.onFlushRequest(() => {
      if (!workspacesReady) {
        api.confirmFlush();
        return;
      }
      void api.saveWorkspaceState(captureWorkspaceState())
        .catch((error: unknown) => console.error(error))
        .finally(() => api.confirmFlush());
    });
  }, [api, captureWorkspaceState, workspacesReady]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    let mounted = true;
    api.getPathSegments(activeTab.path).then((segments) => {
      if (mounted) setBreadcrumbs(segments);
    });
    return () => {
      mounted = false;
    };
  }, [activeTab.path, activeWorkspaceId, api, refreshTick]);

  useEffect(() => {
    const workspaceId = activeWorkspaceId;
    if (!workspaceId) return;
    const tabId = activeTab.id;
    const targetPath = activeTab.path;
    const query = activeTab.search.trim();
    const version = (loadVersions.current[tabId] ?? 0) + 1;
    loadVersions.current[tabId] = version;
    updateTab(workspaceId, tabId, { loading: true, error: null, selectedPaths: [] });

    const timeout = window.setTimeout(() => {
      const request = query.length >= 2 && targetPath !== ROOT_PATH
        ? api.searchDirectory(targetPath, query)
        : api.listDirectory(targetPath);
      request
        .then((entries) => {
          if (loadVersions.current[tabId] !== version) return;
          const filteredEntries = query.length === 1
            ? entries.filter((entry) => entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
            : entries;
          updateTab(workspaceId, tabId, { entries: filteredEntries, loading: false });
        })
        .catch((error: unknown) => {
          if (loadVersions.current[tabId] !== version) return;
          removeRecent(targetPath);
          updateTab(workspaceId, tabId, { entries: [], loading: false, error: errorMessage(error) });
        });
    }, query.length >= 2 ? 280 : 0);

    return () => window.clearTimeout(timeout);
  }, [activeTab.id, activeTab.path, activeTab.search, activeWorkspaceId, api, refreshTick, removeRecent, updateTab]);

  const navigate = useCallback((targetPath: string, tabId = activeTabId, workspaceId = activeWorkspaceId) => {
    if (!workspaceId) return;
    if (targetPath !== ROOT_PATH) recordRecent(targetPath, pathDisplayName(targetPath), 'folder');
    setEditingAddress(false);
    setSessions((current) => {
      const session = current[workspaceId];
      if (!session) return current;
      return {
        ...current,
        [workspaceId]: {
          ...session,
          tabs: session.tabs.map((tab) => {
            if (tab.id !== tabId) return tab;
            const history = [...tab.history.slice(0, tab.historyIndex + 1), targetPath];
            return {
              ...tab,
              path: targetPath,
              history,
              historyIndex: history.length - 1,
              search: '',
              selectedPaths: [],
            };
          }),
        },
      };
    });
  }, [activeTabId, activeWorkspaceId, recordRecent]);

  const goBack = useCallback(() => {
    if (activeTab.historyIndex <= 0) return;
    const historyIndex = activeTab.historyIndex - 1;
    updateActiveTab({ path: activeTab.history[historyIndex], historyIndex, search: '', selectedPaths: [] });
  }, [activeTab, updateActiveTab]);

  const goForward = useCallback(() => {
    if (activeTab.historyIndex >= activeTab.history.length - 1) return;
    const historyIndex = activeTab.historyIndex + 1;
    updateActiveTab({ path: activeTab.history[historyIndex], historyIndex, search: '', selectedPaths: [] });
  }, [activeTab, updateActiveTab]);

  const goUp = useCallback(async (tabId = activeTab.id, workspaceId = activeWorkspaceId) => {
    if (!workspaceId) return;
    const tab = sessions[workspaceId]?.tabs.find((item) => item.id === tabId);
    if (!tab) return;
    try {
      const parentPath = await api.getParentPath(tab.path);
      if (parentPath) navigate(parentPath, tabId, workspaceId);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [activeTab.id, activeWorkspaceId, api, navigate, sessions, showToast]);

  const openEntry = useCallback(async (entry: FileSystemEntry) => {
    if (entry.kind === 'file') {
      const error = await api.openPath(entry.path);
      if (error) {
        showToast(error, 'error');
      } else {
        recordRecent(entry.path, entry.name, 'file', entry.extension);
      }
    } else {
      navigate(entry.path);
    }
  }, [api, navigate, recordRecent, showToast]);

  const openRecent = useCallback(async (recent: RecentEntry) => {
    if (recent.kind === 'folder') {
      navigate(recent.path);
      return;
    }
    try {
      await openEntry(await api.getFileInfo(recent.path));
    } catch (error) {
      removeRecent(recent.path);
      showToast(`La ubicación ya no está disponible: ${errorMessage(error)}`, 'error');
    }
  }, [api, navigate, openEntry, removeRecent, showToast]);

  const selectEntry = useCallback((entry: FileSystemEntry, event: ReactMouseEvent) => {
    if (!entry.path) {
      updateActiveTab({ selectedPaths: [] });
      lastSelectedPath.current = null;
      return;
    }

    let nextSelection: string[];
    if (event.shiftKey && lastSelectedPath.current) {
      const startIndex = activeTab.entries.findIndex((item) => item.path === lastSelectedPath.current);
      const endIndex = activeTab.entries.findIndex((item) => item.path === entry.path);
      if (startIndex >= 0 && endIndex >= 0) {
        const [start, end] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
        nextSelection = activeTab.entries.slice(start, end + 1).map((item) => item.path);
      } else {
        nextSelection = [entry.path];
      }
    } else if (event.ctrlKey || event.metaKey) {
      nextSelection = activeTab.selectedPaths.includes(entry.path)
        ? activeTab.selectedPaths.filter((itemPath) => itemPath !== entry.path)
        : [...activeTab.selectedPaths, entry.path];
    } else {
      nextSelection = [entry.path];
    }
    lastSelectedPath.current = entry.path;
    updateActiveTab({ selectedPaths: nextSelection });
  }, [activeTab, updateActiveTab]);

  const selectByTypeAhead = useCallback((key: string): boolean => {
    const context = `${activeTab.id}:${activeTab.path}`;
    const now = Date.now();
    if (typeAheadContext.current !== context || now - typeAheadTimestamp.current > 900) {
      typeAheadQuery.current = '';
    }
    typeAheadContext.current = context;

    const normalizedKey = key.toLocaleLowerCase('es');
    const query = typeAheadQuery.current + normalizedKey;
    const repeatedKey = query.length > 1 && [...query].every((character) => character === query[0]);
    let prefix = repeatedKey ? query[0] : query;
    const cycle = query.length === 1 || repeatedKey;
    const entryByPath = new Map(activeTab.entries.map((entry) => [entry.path, entry]));
    const visibleEntries = Array.from(document.querySelectorAll<HTMLElement>('.file-view [data-testid="file-entry"]'))
      .flatMap((element) => {
        const entry = entryByPath.get(element.dataset.path ?? '');
        return entry ? [{ entry, element }] : [];
      });
    let matches = visibleEntries.filter(({ entry }) =>
      entry.name.toLocaleLowerCase('es').startsWith(prefix));

    if (!matches.length && prefix.length > 1) {
      prefix = prefix.slice(-1);
      matches = visibleEntries.filter(({ entry }) =>
        entry.name.toLocaleLowerCase('es').startsWith(prefix));
    }

    typeAheadQuery.current = prefix;
    typeAheadTimestamp.current = now;
    if (!matches.length) return false;

    const currentIndex = cycle
      ? matches.findIndex(({ entry }) => entry.path === activeTab.selectedPaths[0])
      : -1;
    const match = matches[(currentIndex + 1) % matches.length];
    lastSelectedPath.current = match.entry.path;
    updateActiveTab({ selectedPaths: [match.entry.path] });
    match.element.focus({ preventScroll: true });
    match.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }, [activeTab, updateActiveTab]);

  const copySelection = useCallback((operation: ClipboardOperation) => {
    if (!activeTab.selectedPaths.length) return;
    setClipboard({ paths: activeTab.selectedPaths, operation });
  }, [activeTab.selectedPaths]);

  const showOperationResult = useCallback((result: OperationResult, successMessage: string) => {
    if (result.failed.length) {
      showToast(`${result.failed[0].message}${result.failed.length > 1 ? ` (+${result.failed.length - 1} errores)` : ''}`, 'error');
    } else if (result.succeeded.length) {
      showToast(successMessage, 'success');
    }
  }, [showToast]);

  const undoLastOperation = useCallback(async () => {
    try {
      const result = await api.undoLastOperation();
      setUndoState(result.undoState);
      showOperationResult(result, `${result.succeeded.length} operación(es) deshecha(s).`);
      applyPathMappings(result.destinations);
      setRefreshTick((value) => value + 1);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [api, applyPathMappings, showOperationResult, showToast]);

  const pasteItems = useCallback(async (targetDirectory?: string) => {
    if (!clipboard?.paths.length) return;
    const target = targetDirectory ?? activeTab.path;
    if (target === ROOT_PATH) {
      showToast('Selecciona una unidad o carpeta para pegar.', 'error');
      return;
    }
    try {
      const result = await api.paste(clipboard.paths, target, clipboard.operation);
      await refreshUndoState();
      showOperationResult(result, `${result.succeeded.length} elemento(s) ${clipboard.operation === 'cut' ? 'movido(s)' : 'copiado(s)'}.`);
      if (clipboard.operation === 'cut') {
        applyPathMappings(result.destinations);
        setClipboard(null);
      }
      setRefreshTick((value) => value + 1);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [activeTab.path, api, applyPathMappings, clipboard, refreshUndoState, showOperationResult, showToast]);

  const requestDelete = useCallback((paths: string[]) => {
    if (!paths.length) return;
    setDialog({
      kind: 'confirm',
      title: paths.length === 1 ? '¿Mover a la Papelera?' : `¿Mover ${paths.length} elementos a la Papelera?`,
      description: paths.length === 1
        ? `"${pathDisplayName(paths[0])}" se enviará a la Papelera de Windows.`
        : 'Los elementos seleccionados se enviarán a la Papelera de Windows.',
      confirmLabel: 'Mover a la Papelera',
      danger: true,
      onConfirm: async () => {
        const result = await api.deletePaths(paths);
        await refreshUndoState();
        showOperationResult(result, 'Elementos enviados a la Papelera.');
        if (clipboard?.paths.some((itemPath) => paths.includes(itemPath))) setClipboard(null);
        setRefreshTick((value) => value + 1);
      },
    });
  }, [api, clipboard?.paths, refreshUndoState, showOperationResult]);

  const moveEntries = useCallback(async (paths: string[], targetFolder: FileSystemEntry) => {
    if (!paths.length || paths.includes(targetFolder.path)) return;
    try {
      const result = await api.paste(paths, targetFolder.path, 'cut');
      await refreshUndoState();
      showOperationResult(result, `${result.succeeded.length} elemento(s) movido(s).`);
      applyPathMappings(result.destinations);
      if (clipboard?.paths.some((itemPath) => paths.includes(itemPath))) setClipboard(null);
      setRefreshTick((value) => value + 1);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [api, applyPathMappings, clipboard?.paths, refreshUndoState, showOperationResult, showToast]);

  const openNewWorkspace = useCallback(() => {
    setDialog({
      kind: 'name',
      action: 'new-workspace',
      title: 'Nuevo workspace',
      description: 'Crea un espacio para organizar grupos y accesos directos.',
      initialValue: `Workspace ${workspaces.length + 1}`,
      confirmLabel: 'Crear',
    });
  }, [workspaces.length]);

  const resolveGroupParent = useCallback((): string | null => {
    if (!activeWorkspaceId) return null;
    if (!selectedNodeId) return activeWorkspaceId;
    const located = locateNode(workspaces, selectedNodeId);
    if (!located || located.workspaceId !== activeWorkspaceId) return activeWorkspaceId;
    if (located.node.type === 'shortcut') return located.parent.id;
    return located.node.id;
  }, [activeWorkspaceId, selectedNodeId, workspaces]);

  const openNewGroup = useCallback((parentId?: string) => {
    const targetId = parentId ?? resolveGroupParent();
    if (!targetId) {
      openNewWorkspace();
      return;
    }
    setDialog({
      kind: 'name',
      action: 'new-group',
      title: 'Nuevo grupo',
      description: 'Puedes arrastrar archivos o crear subgrupos dentro de él.',
      initialValue: 'Nuevo grupo',
      parentId: targetId,
      confirmLabel: 'Crear',
    });
  }, [openNewWorkspace, resolveGroupParent]);

  const renameWorkspaceItem = useCallback((id: string) => {
    const workspace = workspaces.find((item) => item.id === id);
    const located = locateNode(workspaces, id);
    const currentName = workspace?.name ?? located?.node.name;
    if (!currentName) return;
    setDialog({
      kind: 'name',
      action: 'rename-workspace',
      title: 'Renombrar',
      initialValue: currentName,
      nodeId: id,
    });
  }, [workspaces]);

  const deleteWorkspaceItem = useCallback((id: string) => {
    const workspace = workspaces.find((item) => item.id === id);
    const located = locateNode(workspaces, id);
    const node = workspace ?? located?.node;
    if (!node) return;
    const isShortcut = located?.node.type === 'shortcut';
    setDialog({
      kind: 'confirm',
      title: isShortcut ? '¿Quitar acceso directo?' : `¿Eliminar ${node.type === 'workspace' ? 'workspace' : 'grupo'}?`,
      description: isShortcut
        ? `Solo se quitará el acceso directo a "${node.name}". El archivo no se eliminará.`
        : 'Se eliminará esta organización y sus accesos directos. Los archivos originales no se modificarán.',
      confirmLabel: isShortcut ? 'Quitar acceso directo' : 'Eliminar',
      danger: true,
      onConfirm: () => {
        setWorkspaces((current) => {
          if (workspace) return current.filter((item) => item.id !== workspace.id);
          return removeWorkspaceNode(current, id).workspaces;
        });
        if (workspace) {
          setSessions((current) => {
            const next = { ...current };
            delete next[workspace.id];
            return next;
          });
        }
        if (selectedNodeId === id || (located && nodeContains(located.node, selectedNodeId ?? ''))) {
          setSelectedNodeId(located?.parent.id ?? null);
        }
        if (activeWorkspaceId === id) {
          const fallback = workspaces.find((item) => item.id !== id);
          setActiveWorkspaceId(fallback?.id ?? null);
        }
        showToast(isShortcut ? 'Acceso directo eliminado del workspace.' : 'Organización eliminada.', 'success');
      },
    });
  }, [activeWorkspaceId, selectedNodeId, showToast, workspaces]);

  const addShortcuts = useCallback(async (paths: string[], targetId: string) => {
    const target = locateContainer(workspaces, targetId);
    if (!target) return;
    const infos: FileSystemEntry[] = [];
    for (const itemPath of paths) {
      try {
        infos.push(await api.getFileInfo(itemPath));
      } catch (error) {
        showToast(`${pathDisplayName(itemPath)}: ${errorMessage(error)}`, 'error');
      }
    }
    if (!infos.length) return;

    const additions = infos.filter(
      (info) => !target.children.some((child) => child.type === 'shortcut' && child.targetPath === info.path),
    );
    if (!additions.length) {
      showToast('Estos archivos ya están en ese grupo.');
      return;
    }
    setWorkspaces((current) => {
      let next = current;
      for (const info of infos) {
        const container = locateContainer(next, targetId);
        if (!container || container.children.some((child) => child.type === 'shortcut' && child.targetPath === info.path)) continue;
        const shortcut: WorkspaceShortcut = {
          id: crypto.randomUUID(),
          type: 'shortcut',
          name: info.name,
          targetPath: info.path,
          targetKind: info.kind === 'file' ? 'file' : 'folder',
          addedAt: new Date().toISOString(),
        };
        next = insertIntoContainer(next, targetId, shortcut);
      }
      return next;
    });
    if (target.type === 'workspace') setActiveWorkspaceId(target.id);
    showToast(`${additions.length} acceso(s) directo(s) añadido(s).`, 'success');
  }, [api, showToast, workspaces]);

  const addCurrentFolder = useCallback(() => {
    const targetId = resolveGroupParent();
    if (!targetId || activeTab.path === ROOT_PATH) {
      showToast('Abre una unidad o carpeta para poder añadirla.');
      return;
    }
    void addShortcuts([activeTab.path], targetId);
  }, [activeTab.path, addShortcuts, resolveGroupParent, showToast]);

  const calculateDirectorySize = useCallback((entry: FileSystemEntry) => {
    if (directorySizes[entry.path] !== undefined) {
      setDialog({
        kind: 'confirm',
        title: 'Recalculate folder size?',
        description: 'This will scan the folder again and may take some time for large folders.',
        confirmLabel: 'Recalculate',
        onConfirm: () => {
          setDialog(null);
          setDirectorySizesLoading((current) => ({ ...current, [entry.path]: true }));
          void api.getDirectorySize(entry.path, true).then((size) => setDirectorySizes((current) => ({ ...current, [entry.path]: size }))).catch((error) => showToast(errorMessage(error), 'error')).finally(() => setDirectorySizesLoading((current) => ({ ...current, [entry.path]: false })));
        },
      });
      return;
    }
    setDirectorySizesLoading((current) => ({ ...current, [entry.path]: true }));
    void api.getDirectorySize(entry.path).then((size) => setDirectorySizes((current) => ({ ...current, [entry.path]: size }))).catch((error) => showToast(errorMessage(error), 'error')).finally(() => setDirectorySizesLoading((current) => ({ ...current, [entry.path]: false })));
  }, [api, directorySizes, showToast]);

  const moveWorkspaceNode = useCallback((sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const source = locateNode(workspaces, sourceId);
    const target = locateContainer(workspaces, targetId);
    if (!source || !target || nodeContains(source.node, targetId)) {
      showToast('No puedes mover un grupo dentro de sí mismo.');
      return;
    }
    if (source.parent.id === targetId) return;
    if (source.node.type === 'shortcut' && target.children.some((child) => child.type === 'shortcut' && child.targetPath === (source.node as WorkspaceShortcut).targetPath)) {
      showToast('El acceso directo ya existe en el grupo de destino.');
      return;
    }
    const removed = removeWorkspaceNode(workspaces, sourceId);
    if (!removed.removed) return;
    setWorkspaces(insertIntoContainer(removed.workspaces, targetId, removed.removed));
    setSelectedNodeId(sourceId);
    if (target.type === 'workspace') setActiveWorkspaceId(target.id);
    showToast('Elemento movido dentro del workspace.', 'success');
  }, [showToast, workspaces]);

  const openShortcut = useCallback(async (shortcut: WorkspaceShortcut) => {
    try {
      const info = await api.getFileInfo(shortcut.targetPath);
      if (info.kind === 'file') {
        await openEntry(info);
        return;
      }
      const workspaceId = activeWorkspaceIdRef.current;
      if (!workspaceId) return;
      recordRecent(info.path, info.name, 'folder');
      setContextMenu(null);
      setEditingAddress(false);
      lastSelectedPath.current = null;
      setSessions((current) => {
        const session = current[workspaceId];
        if (!session) return current;
        const targetKey = normalizeWorkspacePath(info.path);
        const existingTab = session.tabs.find((tab) => normalizeWorkspacePath(tab.path) === targetKey);
        if (existingTab) {
          return { ...current, [workspaceId]: { ...session, activeTabId: existingTab.id } };
        }
        const tab: BrowserTab = {
          ...createBrowserTab(),
          path: info.path,
          history: [info.path],
          historyIndex: 0,
        };
        return {
          ...current,
          [workspaceId]: { ...session, tabs: [...session.tabs, tab], activeTabId: tab.id },
        };
      });
    } catch (error) {
      showToast(`La ubicación ya no está disponible: ${errorMessage(error)}`, 'error');
    }
  }, [api, openEntry, recordRecent, showToast]);

  const selectWorkspace = useCallback((id: string) => {
    setActiveWorkspaceId(id);
    setSelectedNodeId(null);
    setContextMenu(null);
    setEditingAddress(false);
    lastSelectedPath.current = null;
  }, []);

  const selectWorkspaceNode = useCallback((id: string) => {
    setSelectedNodeId(id);
    const located = locateNode(workspaces, id);
    if (located) setActiveWorkspaceId(located.workspaceId);
  }, [workspaces]);

  const toggleWorkspaceNode = useCallback((id: string) => {
    setWorkspaces((current) => updateWorkspaceNode(current, id, (node) =>
      node.type === 'group' ? { ...node, expanded: !node.expanded } : node,
    ));
  }, []);

  const openFileContextMenu = useCallback((event: ReactMouseEvent, entry: FileSystemEntry) => {
    event.preventDefault();
    const paths = activeTab.selectedPaths.includes(entry.path) ? activeTab.selectedPaths : [entry.path];
    if (!activeTab.selectedPaths.includes(entry.path)) updateActiveTab({ selectedPaths: [entry.path] });
    setContextMenu({ kind: 'file', x: event.clientX, y: event.clientY, paths, entry });
  }, [activeTab, updateActiveTab]);

  const openFolderContextMenu = useCallback((event: ReactMouseEvent) => {
    event.preventDefault();
    updateActiveTab({ selectedPaths: [] });
    setContextMenu({ kind: 'folder', x: event.clientX, y: event.clientY });
  }, [updateActiveTab]);

  const openWorkspaceContextMenu = useCallback((event: ReactMouseEvent, id: string) => {
    event.preventDefault();
    const located = locateNode(workspaces, id);
    if (located) setActiveWorkspaceId(located.workspaceId);
    else if (workspaces.some((workspace) => workspace.id === id)) setActiveWorkspaceId(id);
    setSelectedNodeId(id);
    setContextMenu({ kind: 'workspace', x: event.clientX, y: event.clientY, nodeId: id });
  }, [workspaces]);

  const openRenameFile = useCallback((itemPath: string) => {
    setDialog({
      kind: 'name',
      action: 'rename-file',
      title: 'Renombrar',
      initialValue: pathDisplayName(itemPath),
      path: itemPath,
    });
  }, []);

  const showProperties = useCallback(async (paths: string[]) => {
    try {
      if (paths.length === 1 && await api.tryShowNativeProperties(paths[0])) return;
      const properties = await api.getProperties(paths);
      setDialog({
        kind: 'properties',
        title: properties.length === 1 ? `Propiedades de ${properties[0].name}` : `Propiedades (${properties.length})`,
        properties,
      });
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [api, showToast]);

  const openMetadata = useCallback((itemPath: string, name: string) => {
    setDialog({ kind: 'metadata', path: itemPath, name });
  }, []);

  const openGlobalSearch = useCallback((initialQuery?: string, initialFilters?: GlobalSearchFilters) => {
    setDialog({ kind: 'global-search', initialQuery, initialFilters });
  }, []);

  const openCommandPalette = useCallback(() => {
    setDialog({ kind: 'command-palette' });
  }, []);

  const openSavedSearch = useCallback((search: SavedSearch) => {
    openGlobalSearch(search.query, search.filters);
  }, [openGlobalSearch]);

  const revealPath = useCallback(async (itemPath: string) => {
    try {
      await api.revealPath(itemPath);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [api, showToast]);

  const openTerminal = useCallback(async (targetPath = activeTab.path) => {
    if (targetPath === ROOT_PATH) return;
    try {
      await api.openTerminal(targetPath);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [activeTab.path, api, showToast]);

  const openWith = useCallback(async (itemPath: string) => {
    try {
      await api.openWith(itemPath);
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  }, [api, showToast]);

  const handleNameConfirm = useCallback(async (nameDialog: Extract<DialogState, { kind: 'name' }>, value: string) => {
    const cleanValue = value.trim();
    if (nameDialog.action === 'new-workspace') {
      const workspace: Workspace = {
        id: crypto.randomUUID(),
        type: 'workspace',
        name: cleanValue,
        expanded: true,
        children: [],
        savedSearches: [],
        pathMetadata: {},
        recents: [],
      };
      setWorkspaces((current) => [...current, workspace]);
      setSessions((current) => ({ ...current, [workspace.id]: createBrowserSession() }));
      selectWorkspace(workspace.id);
      setSelectedNodeId(workspace.id);
      showToast('Workspace creado.', 'success');
      return;
    }

    if (nameDialog.action === 'new-group') {
      const group: WorkspaceGroup = {
        id: crypto.randomUUID(),
        type: 'group',
        name: cleanValue,
        expanded: true,
        children: [],
      };
      setWorkspaces((current) => insertIntoContainer(current, nameDialog.parentId!, group));
      setSelectedNodeId(group.id);
      const located = locateContainer(workspaces, nameDialog.parentId!);
      if (located?.type === 'workspace') setActiveWorkspaceId(located.id);
      showToast('Grupo creado.', 'success');
      return;
    }

    if (nameDialog.action === 'rename-workspace') {
      const id = nameDialog.nodeId!;
      setWorkspaces((current) => current.map((workspace) =>
        workspace.id === id ? { ...workspace, name: cleanValue } : workspace,
      ));
      setWorkspaces((current) => updateWorkspaceNode(current, id, (node) => ({ ...node, name: cleanValue })));
      showToast('Nombre actualizado.', 'success');
      return;
    }

    if (nameDialog.action === 'create-folder') {
      const targetPath = nameDialog.targetPath ?? activeTab.path;
      if (targetPath === ROOT_PATH) throw new Error('Selecciona una unidad o carpeta primero.');
      await api.createFolder(targetPath, cleanValue);
      await refreshUndoState();
      setRefreshTick((tick) => tick + 1);
      showToast('Carpeta creada.', 'success');
      return;
    }

    if (nameDialog.action === 'create-file') {
      const fileType = nameDialog.fileType!;
      const targetPath = nameDialog.targetPath ?? activeTab.path;
      if (targetPath === ROOT_PATH) throw new Error('Selecciona una unidad o carpeta primero.');
      await api.createFile(targetPath, cleanValue, fileType.kind);
      await refreshUndoState();
      setRefreshTick((tick) => tick + 1);
      showToast(`${fileType.label} creado.`, 'success');
      return;
    }

    const itemPath = nameDialog.path!;
    const destinationPath = await api.renamePath(itemPath, cleanValue);
    await refreshUndoState();
    applyPathMappings({ [itemPath]: destinationPath });
    setRefreshTick((tick) => tick + 1);
    showToast('Elemento renombrado.', 'success');
  }, [activeTab, api, applyPathMappings, refreshUndoState, selectWorkspace, showToast, workspaces]);

  const newTab = useCallback(() => {
    if (!activeWorkspaceId) return;
    const tab = createBrowserTab();
    setSessions((current) => {
      const session = current[activeWorkspaceId];
      if (!session) return current;
      return {
        ...current,
        [activeWorkspaceId]: { ...session, tabs: [...session.tabs, tab], activeTabId: tab.id },
      };
    });
    setContextMenu(null);
    lastSelectedPath.current = null;
  }, [activeWorkspaceId]);

  const selectTab = useCallback((id: string) => {
    if (!activeWorkspaceId) return;
    setSessions((current) => {
      const session = current[activeWorkspaceId];
      if (!session || session.activeTabId === id) return current;
      return { ...current, [activeWorkspaceId]: { ...session, activeTabId: id } };
    });
    setContextMenu(null);
    lastSelectedPath.current = null;
  }, [activeWorkspaceId]);

  const closeTab = useCallback((id: string) => {
    if (!activeWorkspaceId) return;
    setSessions((current) => {
      const session = current[activeWorkspaceId];
      if (!session) return current;
      const index = session.tabs.findIndex((tab) => tab.id === id);
      const remaining = session.tabs.filter((tab) => tab.id !== id);
      const nextTabs = remaining.length ? remaining : [createBrowserTab()];
      const nextActiveTabId = session.activeTabId === id
        ? nextTabs[Math.max(0, index - 1)].id
        : session.activeTabId;
      return {
        ...current,
        [activeWorkspaceId]: { tabs: nextTabs, activeTabId: nextActiveTabId },
      };
    });
    setContextMenu(null);
    lastSelectedPath.current = null;
  }, [activeWorkspaceId]);

  const setView = useCallback((view: ViewMode) => {
    updateActiveTab({ view });
  }, [updateActiveTab]);

  const sortFiles = useCallback((key: FileSortKey, ascending?: boolean) => {
    updateActiveTab({
      sortKey: key,
      sortAscending: ascending ?? (activeTab.sortKey === key ? !activeTab.sortAscending : true),
    });
  }, [activeTab.sortAscending, activeTab.sortKey, updateActiveTab]);

  const toggleDetailColumn = useCallback((column: DetailColumn) => {
    const visible = activeTab.detailColumns.includes(column);
    updateActiveTab({
      detailColumns: visible
        ? activeTab.detailColumns.filter((item) => item !== column)
        : [...activeTab.detailColumns, column],
    });
  }, [activeTab.detailColumns, updateActiveTab]);

  const resetDetailColumns = useCallback(() => {
    updateActiveTab({ detailColumns: [...DEFAULT_DETAIL_COLUMNS] });
  }, [updateActiveTab]);

  const setDetailColumnWidth = useCallback((column: DetailColumnKey, width: number) => {
    const nextWidth = Math.max(
      DETAIL_COLUMN_MIN_WIDTH,
      Math.min(DETAIL_COLUMN_MAX_WIDTH, Math.round(width)),
    );
    updateActiveTab({
      detailColumnWidths: { ...activeTab.detailColumnWidths, [column]: nextWidth },
    });
  }, [activeTab.detailColumnWidths, updateActiveTab]);

  const resetDetailColumnWidths = useCallback(() => {
    updateActiveTab({ detailColumnWidths: { ...DEFAULT_DETAIL_COLUMN_WIDTHS } });
  }, [updateActiveTab]);

  useEffect(() => {
    const wantsDimensions = activeTab.detailColumns.includes('dimensions') || activeTab.sortKey === 'dimensions';
    const wantsDuration = activeTab.detailColumns.includes('duration') || activeTab.sortKey === 'duration';
    if (!wantsDimensions && !wantsDuration) return;
    const paths = activeTab.entries.flatMap((entry) => {
      if (entry.kind !== 'file') return [];
      const extension = entry.extension.toLowerCase();
      const dimensionCandidate = wantsDimensions &&
        (IMAGE_EXTENSIONS.includes(extension) || VIDEO_EXTENSIONS.includes(extension));
      const durationCandidate = wantsDuration && MEDIA_EXTENSIONS.includes(extension);
      return dimensionCandidate || durationCandidate ? [entry.path] : [];
    });
    if (!paths.length) return;
    let cancelled = false;
    let attempt = 0;
    const load = async (): Promise<void> => {
      attempt += 1;
      let details: Record<string, EntryMediaDetails> = {};
      try {
        details = await api.getMediaDetails(paths);
      } catch {
        details = {};
      }
      if (cancelled) return;
      if (Object.keys(details).length) {
        setMediaDetails((previous) => ({ ...previous, ...details }));
      }
      const missing = paths.filter((itemPath) => {
        const value = details[itemPath];
        return !value || Object.keys(value).length === 0;
      });
      if (missing.length && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (!cancelled) await load();
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [activeTab.detailColumns, activeTab.entries, activeTab.sortKey, api]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const isTyping = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && key === 'f') {
        event.preventDefault();
        openGlobalSearch();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'p') {
        event.preventDefault();
        openCommandPalette();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'l') {
        event.preventDefault();
        setAddressDraft(activeTab.path);
        setEditingAddress(true);
        return;
      }
      if (isTyping || dialog || contextMenu) return;
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        void undoLastOperation();
        return;
      }
      if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        goForward();
      } else if ((event.ctrlKey || event.metaKey) && key === 'c') {
        event.preventDefault();
        copySelection('copy');
      } else if ((event.ctrlKey || event.metaKey) && key === 'x') {
        event.preventDefault();
        copySelection('cut');
      } else if ((event.ctrlKey || event.metaKey) && key === 'v') {
        event.preventDefault();
        void pasteItems();
      } else if ((event.ctrlKey || event.metaKey) && key === 'a') {
        event.preventDefault();
        updateActiveTab({ selectedPaths: activeTab.entries.map((entry) => entry.path) });
      } else if ((event.ctrlKey || event.metaKey) && key === 'f') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('.search-input')?.focus();
      } else if ((event.ctrlKey || event.metaKey) && key === 't') {
        event.preventDefault();
        newTab();
      } else if ((event.ctrlKey || event.metaKey) && key === 'w') {
        event.preventDefault();
        closeTab(activeTab.id);
      } else if (event.key === 'F5') {
        event.preventDefault();
        setRefreshTick((value) => value + 1);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        void goUp();
      } else if (event.key === 'Delete') {
        event.preventDefault();
        requestDelete(activeTab.selectedPaths);
      } else if (event.key === 'F2' && activeTab.selectedPaths.length === 1) {
        event.preventDefault();
        openRenameFile(activeTab.selectedPaths[0]);
      } else if (event.key === 'Enter' && activeTab.selectedPaths.length === 1) {
        const selected = activeTab.entries.find((entry) => entry.path === activeTab.selectedPaths[0]);
        if (selected) void openEntry(selected);
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1 && event.key !== ' ') {
        if (selectByTypeAhead(event.key)) event.preventDefault();
      } else if (event.key === 'Escape') {
        typeAheadQuery.current = '';
        typeAheadTimestamp.current = 0;
        updateActiveTab({ selectedPaths: [] });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, closeTab, contextMenu, copySelection, dialog, goBack, goForward, goUp, newTab, openCommandPalette, openEntry, openGlobalSearch, openRenameFile, pasteItems, requestDelete, selectByTypeAhead, undoLastOperation, updateActiveTab]);

  const buildNewMenuItems = useCallback((targetPath: string): ContextMenuItem[] => {
    const disabled = targetPath === ROOT_PATH;
    return [
      {
        label: 'Carpeta',
        icon: FolderPlus,
        disabled,
        onClick: () => setDialog({
          kind: 'name',
          action: 'create-folder',
          title: 'Nueva carpeta',
          initialValue: 'Nueva carpeta',
          confirmLabel: 'Crear',
          targetPath,
        }),
      },
      ...NEW_FILE_TYPES.map((fileType) => ({
        label: fileType.label,
        icon: newFileIcons[fileType.kind],
        disabled,
        onClick: () => setDialog({
          kind: 'name' as const,
          action: 'create-file' as const,
          title: fileType.defaultName,
          description: `El archivo se creará con la extensión .${fileType.extension}.`,
          initialValue: fileType.defaultName,
          confirmLabel: 'Crear',
          targetPath,
          fileType,
        }),
      })),
    ];
  }, []);

  const fileMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (contextMenu?.kind !== 'file') return [];
    const { paths, entry } = contextMenu;
    const single = paths.length === 1;
    const targetDirectory = single && entry.kind !== 'file' ? entry.path : activeTab.path;
    return [
      { label: 'Deshacer', icon: Undo2, shortcut: 'Ctrl+Z', disabled: !undoState.available, onClick: () => void undoLastOperation() },
      { label: 'Abrir', icon: FolderOpen, disabled: !single, onClick: () => void openEntry(entry) },
      { label: 'Mostrar en el Explorador', icon: ExternalLink, disabled: !single, onClick: () => void revealPath(entry.path) },
      { separator: true },
      { label: 'Cortar', icon: Scissors, shortcut: 'Ctrl+X', onClick: () => copySelection('cut') },
      { label: 'Copiar', icon: Copy, shortcut: 'Ctrl+C', onClick: () => copySelection('copy') },
      { label: 'Pegar', icon: ClipboardPaste, shortcut: 'Ctrl+V', disabled: !clipboard || targetDirectory === ROOT_PATH, onClick: () => void pasteItems(targetDirectory) },
      { separator: true },
      { label: 'Nuevo', icon: FilePlus2, children: buildNewMenuItems(targetDirectory) },
      ...(entry.kind !== 'file' ? [{
        label: 'Ordenar',
        icon: ArrowDownUp,
        children: [
          { label: 'Nombre (A-Z)', checked: activeTab.sortKey === 'name' && activeTab.sortAscending, onClick: () => sortFiles('name', true) },
          { label: 'Nombre (Z-A)', checked: activeTab.sortKey === 'name' && !activeTab.sortAscending, onClick: () => sortFiles('name', false) },
          { label: 'Fecha de modificación', checked: activeTab.sortKey === 'modified', onClick: () => sortFiles('modified') },
          { label: 'Fecha de creación', checked: activeTab.sortKey === 'created', onClick: () => sortFiles('created') },
          { label: 'Tipo de archivo', checked: activeTab.sortKey === 'type', onClick: () => sortFiles('type') },
        ],
      }] : []),
      { label: 'Abrir terminal', icon: SquareTerminal, disabled: targetDirectory === ROOT_PATH, onClick: () => void openTerminal(targetDirectory) },
      { label: 'Nueva carpeta', icon: FolderPlus, disabled: targetDirectory === ROOT_PATH, onClick: () => setDialog({ kind: 'name', action: 'create-folder', title: 'Nueva carpeta', initialValue: 'Nueva carpeta', confirmLabel: 'Crear', targetPath: targetDirectory }) },
      { label: 'Renombrar', icon: Pencil, shortcut: 'F2', disabled: !single, onClick: () => openRenameFile(entry.path) },
      { label: 'Eliminar', icon: Trash2, shortcut: 'Supr', danger: true, onClick: () => requestDelete(paths) },
      { separator: true },
      { label: 'Propiedades', icon: Info, onClick: () => void showProperties(paths) },
      { label: 'Etiquetas y notas…', icon: Tag, disabled: !single, onClick: () => openMetadata(entry.path, entry.name) },
      { label: 'Abrir con…', icon: ExternalLink, disabled: !single || entry.kind !== 'file', onClick: () => void openWith(entry.path) },
    ];
  }, [activeTab.path, buildNewMenuItems, clipboard, contextMenu, copySelection, openEntry, openMetadata, openRenameFile, openTerminal, openWith, pasteItems, revealPath, requestDelete, showProperties, undoLastOperation, undoState.available]);

  const folderMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (contextMenu?.kind !== 'folder') return [];
    const atRoot = activeTab.path === ROOT_PATH;
    return [
      { label: 'Deshacer', icon: Undo2, shortcut: 'Ctrl+Z', disabled: !undoState.available, onClick: () => void undoLastOperation() },
      {
        label: 'Nuevo',
        icon: FilePlus2,
        children: buildNewMenuItems(activeTab.path),
      },
      { label: 'Abrir terminal', icon: SquareTerminal, disabled: atRoot, onClick: () => void openTerminal(activeTab.path) },
      { label: 'Mostrar en el Explorador', icon: ExternalLink, disabled: atRoot, onClick: () => void revealPath(activeTab.path) },
      { separator: true },
      {
        label: 'Ordenar',
        icon: ArrowDownUp,
        children: [
          { label: 'Nombre (A-Z)', checked: activeTab.sortKey === 'name' && activeTab.sortAscending, onClick: () => sortFiles('name', true) },
          { label: 'Nombre (Z-A)', checked: activeTab.sortKey === 'name' && !activeTab.sortAscending, onClick: () => sortFiles('name', false) },
          { label: 'Fecha de modificación', checked: activeTab.sortKey === 'modified', onClick: () => sortFiles('modified') },
          { label: 'Fecha de creación', checked: activeTab.sortKey === 'created', onClick: () => sortFiles('created') },
          { label: 'Tipo de archivo', checked: activeTab.sortKey === 'type', onClick: () => sortFiles('type') },
        ],
      },
      { label: 'Actualizar', icon: RefreshCw, shortcut: 'F5', onClick: () => setRefreshTick((value) => value + 1) },
      { separator: true },
      { label: 'Propiedades', icon: Info, disabled: atRoot, onClick: () => void showProperties([activeTab.path]) },
      { label: 'Etiquetas y notas de esta carpeta…', icon: Tag, disabled: atRoot, onClick: () => openMetadata(activeTab.path, pathDisplayName(activeTab.path)) },
    ];
  }, [activeTab.path, activeTab.sortAscending, activeTab.sortKey, buildNewMenuItems, contextMenu, openMetadata, openTerminal, revealPath, showProperties, sortFiles, undoLastOperation, undoState.available]);

  const workspaceMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (contextMenu?.kind !== 'workspace') return [];
    const workspace = workspaces.find((item) => item.id === contextMenu.nodeId);
    const located = locateNode(workspaces, contextMenu.nodeId);
    const node = workspace ?? located?.node;
    if (!node) return [];
    if (node.type === 'shortcut') {
      return [
        { label: 'Abrir', icon: FolderOpen, onClick: () => void openShortcut(node) },
        { label: 'Mostrar en el Explorador', icon: ExternalLink, onClick: () => void revealPath(node.targetPath) },
        { separator: true },
        { label: 'Renombrar acceso directo', icon: Pencil, onClick: () => renameWorkspaceItem(node.id) },
        { label: 'Etiquetas y notas…', icon: Tag, onClick: () => openMetadata(node.targetPath, node.name) },
        { label: 'Quitar del workspace', icon: Unlink, danger: true, onClick: () => deleteWorkspaceItem(node.id) },
      ];
    }
    return [
      { label: node.type === 'workspace' ? 'Nuevo grupo' : 'Nuevo subgrupo', icon: FolderPlus, onClick: () => openNewGroup(node.id) },
      { label: 'Renombrar', icon: Pencil, onClick: () => renameWorkspaceItem(node.id) },
      { label: node.type === 'workspace' ? 'Eliminar workspace' : 'Eliminar grupo', icon: Trash2, danger: true, onClick: () => deleteWorkspaceItem(node.id) },
    ];
  }, [contextMenu, deleteWorkspaceItem, openMetadata, openNewGroup, openShortcut, renameWorkspaceItem, revealPath, workspaces]);

  const selectedSize = useMemo(() => activeTab.entries
    .filter((entry) => activeTab.selectedPaths.includes(entry.path))
    .reduce((total, entry) => total + entry.size, 0), [activeTab.entries, activeTab.selectedPaths]);

  const contextItems = contextMenu?.kind === 'file'
    ? fileMenuItems
    : contextMenu?.kind === 'folder'
      ? folderMenuItems
      : workspaceMenuItems;

  const commandItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [
      { id: 'global-search', title: 'Abrir búsqueda global', icon: Globe2, shortcut: 'Ctrl+Mayús+F', run: () => openGlobalSearch() },
      { id: 'new-tab', title: 'Nueva pestaña', icon: FilePlus2, shortcut: 'Ctrl+T', disabled: !activeWorkspaceId, run: newTab },
      { id: 'go-back', title: 'Atrás', icon: ArrowLeft, shortcut: 'Alt+←', disabled: activeTab.historyIndex <= 0, run: goBack },
      { id: 'go-forward', title: 'Adelante', icon: ArrowRight, shortcut: 'Alt+→', disabled: activeTab.historyIndex >= activeTab.history.length - 1, run: goForward },
      { id: 'go-up', title: 'Subir un nivel', icon: ArrowUp, shortcut: 'Retroceso', disabled: activeTab.path === ROOT_PATH, run: () => void goUp() },
      { id: 'refresh', title: 'Actualizar carpeta', icon: RefreshCw, shortcut: 'F5', run: () => setRefreshTick((value) => value + 1) },
      { id: 'undo', title: undoState.label ? `Deshacer: ${undoState.label}` : 'Deshacer', icon: Undo2, shortcut: 'Ctrl+Z', disabled: !undoState.available, run: () => void undoLastOperation() },
      { id: 'view-grid', title: 'Ver en cuadrícula', icon: Grid2X2, run: () => setView('grid') },
      { id: 'view-list', title: 'Ver en lista', icon: List, run: () => setView('list') },
      { id: 'view-details', title: 'Ver en detalles', icon: Table2, run: () => setView('details') },
      { id: 'toggle-preview', title: previewOpen ? 'Ocultar vista previa' : 'Mostrar vista previa', icon: PanelRight, run: () => setPreviewOpen((open) => !open) },
      {
        id: 'new-folder',
        title: 'Nueva carpeta',
        icon: FolderPlus,
        disabled: activeTab.path === ROOT_PATH,
        run: () => setDialog({ kind: 'name', action: 'create-folder', title: 'Nueva carpeta', initialValue: 'Nueva carpeta', confirmLabel: 'Crear', targetPath: activeTab.path }),
      },
      {
        id: 'new-text-file',
        title: 'Nuevo documento de texto',
        icon: FileText,
        disabled: activeTab.path === ROOT_PATH,
        run: () => setDialog({ kind: 'name', action: 'create-file', title: 'Nuevo documento de texto', description: 'El archivo se creará con la extensión .txt.', initialValue: 'Nuevo documento de texto', confirmLabel: 'Crear', targetPath: activeTab.path, fileType: NEW_FILE_TYPES[0] }),
      },
      { id: 'open-terminal', title: 'Abrir terminal aquí', icon: SquareTerminal, disabled: activeTab.path === ROOT_PATH, run: () => void openTerminal() },
      { id: 'new-workspace', title: 'Nuevo workspace', icon: FolderKanban, run: openNewWorkspace },
      { id: 'new-group', title: 'Nuevo grupo', icon: FolderPlus, disabled: !activeWorkspaceId, run: () => openNewGroup() },
      { id: 'add-current-folder', title: 'Añadir carpeta actual al workspace', icon: Link2, disabled: !activeWorkspaceId || activeTab.path === ROOT_PATH, run: addCurrentFolder },
      { id: 'metadata-current-folder', title: 'Etiquetas y notas de esta carpeta', icon: Tag, disabled: activeTab.path === ROOT_PATH, run: () => openMetadata(activeTab.path, pathDisplayName(activeTab.path)) },
    ];
    for (const workspace of workspaces.slice(0, 12)) {
      items.push({
        id: `workspace-${workspace.id}`,
        title: `Cambiar a ${workspace.name}`,
        subtitle: 'Workspace',
        icon: FolderKanban,
        keywords: 'workspace espacio de trabajo',
        disabled: workspace.id === activeWorkspaceId,
        run: () => selectWorkspace(workspace.id),
      });
    }
    for (const search of activeWorkspace?.savedSearches ?? []) {
      items.push({
        id: `saved-search-${search.id}`,
        title: search.name,
        subtitle: search.query,
        icon: Bookmark,
        keywords: 'búsqueda guardada buscar',
        run: () => openSavedSearch(search),
      });
    }
    for (const recent of (activeWorkspace?.recents ?? []).slice(0, 10)) {
      items.push({
        id: `recent-${normalizeWorkspacePath(recent.path)}`,
        title: recent.name,
        subtitle: recent.path,
        icon: recent.kind === 'folder' ? FolderOpen : Clock3,
        keywords: 'reciente abrir',
        run: () => void openRecent(recent),
      });
    }
    return items;
  }, [activeTab.history.length, activeTab.historyIndex, activeTab.path, activeWorkspace, activeWorkspaceId, addCurrentFolder, goBack, goForward, goUp, newTab, openGlobalSearch, openMetadata, openNewGroup, openNewWorkspace, openRecent, openSavedSearch, openTerminal, previewOpen, selectWorkspace, setView, undoLastOperation, undoState.available, undoState.label, workspaces]);

  return (
    <div className="app-shell" data-testid="app-root">
      <TitleBar
        tabs={tabs}
        activeTabId={activeTab.id}
        onSelectTab={selectTab}
        onCloseTab={closeTab}
        onNewTab={newTab}
        appName={appName}
      />

      <div className="command-bar">
        <div className="command-buttons">
          <button className="icon-button" disabled={activeTab.historyIndex <= 0} onClick={goBack} title="Atrás (Alt+←)" aria-label="Atrás"><ArrowLeft size={18} /></button>
          <button className="icon-button" disabled={activeTab.historyIndex >= activeTab.history.length - 1} onClick={goForward} title="Adelante (Alt+→)" aria-label="Adelante"><ArrowRight size={18} /></button>
          <button className="icon-button" disabled={activeTab.path === ROOT_PATH} onClick={() => void goUp()} title="Subir un nivel (Retroceso)" aria-label="Subir"><ArrowUp size={18} /></button>
          <button className="icon-button" onClick={() => setRefreshTick((value) => value + 1)} title="Actualizar (F5)" aria-label="Actualizar"><RefreshCw size={16} /></button>
          <button
            className="icon-button"
            data-testid="undo-operation"
            disabled={!undoState.available}
            onClick={() => void undoLastOperation()}
            title={undoState.available ? `Deshacer: ${undoState.label} (Ctrl+Z)` : 'No hay operaciones para deshacer'}
            aria-label="Deshacer"
          ><Undo2 size={17} /></button>
        </div>

        <div className="address-bar">
          {editingAddress ? (
            <input
              className="address-input"
              autoFocus
              value={addressDraft}
              onChange={(event) => setAddressDraft(event.target.value)}
              onBlur={() => setEditingAddress(false)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && addressDraft.trim()) navigate(addressDraft.trim());
                if (event.key === 'Escape') setEditingAddress(false);
              }}
            />
          ) : (
            <button className="breadcrumbs" onClick={() => { setAddressDraft(activeTab.path); setEditingAddress(true); }} title="Haz clic para editar la ruta">
              {breadcrumbs.map((crumb, index) => (
                <span className="breadcrumb-part" key={crumb.path}>
                  {index > 0 && <span className="breadcrumb-separator">›</span>}
                  <span className="breadcrumb-label" onClick={(event) => { event.stopPropagation(); navigate(crumb.path); }}>{crumb.name}</span>
                </span>
              ))}
            </button>
          )}
        </div>

        <button
          className="icon-button"
          data-testid="open-global-search"
          onClick={() => setDialog({ kind: 'global-search' })}
          title="Búsqueda global (Ctrl+Mayús+F)"
          aria-label="Búsqueda global"
        ><Globe2 size={17} /></button>
        <div className="search-box">
          <Search size={15} />
          <input
            className="search-input"
            placeholder={`Buscar en ${activeTab.path === ROOT_PATH ? 'este equipo' : pathDisplayName(activeTab.path)}`}
            value={activeTab.search}
            disabled={activeTab.path === ROOT_PATH}
            onChange={(event) => updateActiveTab({ search: event.target.value })}
          />
          {activeTab.search && <button className="clear-search" onClick={() => updateActiveTab({ search: '' })} aria-label="Borrar búsqueda"><X size={13} /></button>}
        </div>

        <div className="view-switcher" aria-label="Modo de vista">
          <button className={activeTab.view === 'grid' ? 'active' : ''} data-testid="view-grid" onClick={() => setView('grid')} title="Iconos grandes" aria-label="Iconos grandes"><Grid2X2 size={16} /></button>
          <button
            className={activeTab.view === 'grid' && activeTab.showThumbnails ? 'active' : ''}
            data-testid="toggle-thumbnails"
            onClick={() => updateActiveTab({ showThumbnails: !activeTab.showThumbnails })}
            disabled={activeTab.view !== 'grid'}
            title={activeTab.showThumbnails ? 'Ocultar miniaturas' : 'Mostrar miniaturas'}
            aria-label="Miniaturas"
            aria-pressed={activeTab.view === 'grid' && activeTab.showThumbnails}
          ><ImageIcon size={16} /></button>
          <button className={activeTab.view === 'list' ? 'active' : ''} onClick={() => setView('list')} title="Lista" aria-label="Lista"><List size={17} /></button>
          <button className={activeTab.view === 'details' ? 'active' : ''} onClick={() => setView('details')} title="Detalles" aria-label="Detalles"><Table2 size={16} /></button>
        </div>
        <button
          className={`icon-button ${previewOpen ? 'active' : ''}`}
          data-testid="toggle-preview"
          onClick={() => setPreviewOpen((open) => !open)}
          title={previewOpen ? 'Ocultar panel de vista previa' : 'Mostrar panel de vista previa'}
          aria-label="Panel de vista previa"
          aria-pressed={previewOpen}
        ><PanelRight size={17} /></button>
        <button
          className="icon-button"
          data-testid="open-command-palette"
          onClick={openCommandPalette}
          title="Paleta de comandos (Ctrl+P)"
          aria-label="Paleta de comandos"
        ><Command size={18} /></button>
      </div>

      <div className={`explorer-body ${previewOpen ? 'preview-open' : ''}`}>
        <WorkspacePanel
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          selectedNodeId={selectedNodeId}
          pathMetadata={activeWorkspace?.pathMetadata ?? {}}
          onSelectWorkspace={selectWorkspace}
          onSelectNode={selectWorkspaceNode}
          onToggleNode={toggleWorkspaceNode}
          onNewWorkspace={openNewWorkspace}
          onNewGroup={() => openNewGroup()}
          onRename={renameWorkspaceItem}
          onDelete={deleteWorkspaceItem}
          onOpenShortcut={(shortcut) => void openShortcut(shortcut)}
          onContextMenu={openWorkspaceContextMenu}
          onMoveNode={moveWorkspaceNode}
          onDropPaths={(paths, targetId) => void addShortcuts(paths, targetId)}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((value) => !value)}
          onSettings={() => setSettingsOpen(true)}
          onAbout={() => setAboutOpen(true)}
        />
        <div className="pane-divider navigation-divider" />
        <NavigationSidebar
          roots={roots}
          currentPath={activeTab.path}
          recents={activeWorkspace?.recents ?? []}
          onNavigate={navigate}
          onOpenRecent={(recent) => void openRecent(recent)}
          onAddCurrentFolder={addCurrentFolder}
          canAddCurrentFolder={Boolean(activeWorkspaceId) && activeTab.path !== ROOT_PATH}
          onAbout={() => setAboutOpen(true)}
        />
        <main
          className="file-pane"
          onContextMenu={(event) => {
            if ((event.target as HTMLElement).closest('[data-testid="file-entry"]')) return;
            openFolderContextMenu(event);
          }}
        >
          <FileView
            entries={activeTab.entries}
            viewMode={activeTab.view}
            showThumbnails={activeTab.showThumbnails}
            sortKey={activeTab.sortKey}
            sortAscending={activeTab.sortAscending}
            onSort={sortFiles}
            detailColumns={activeTab.detailColumns}
            detailColumnWidths={activeTab.detailColumnWidths}
            mediaDetails={mediaDetails}
            onToggleDetailColumn={toggleDetailColumn}
            onResetDetailColumns={resetDetailColumns}
            onColumnWidthChange={setDetailColumnWidth}
            onResetColumnWidths={resetDetailColumnWidths}
            selectedPaths={activeTab.selectedPaths}
            loading={activeTab.loading}
            error={activeTab.error}
            searchActive={searchActive}
            onOpen={(entry) => void openEntry(entry)}
            onSelect={selectEntry}
            onContextMenu={openFileContextMenu}
            onMoveEntries={(paths, targetFolder) => void moveEntries(paths, targetFolder)}
            onRetry={() => setRefreshTick((value) => value + 1)}
            directorySizes={directorySizes}
            directorySizesLoading={directorySizesLoading}
            onCalculateDirectorySize={calculateDirectorySize}
          />
        </main>
        {previewOpen && (
          <>
            <div className="pane-divider preview-divider" />
            <PreviewPane entry={previewEntry} onClose={() => setPreviewOpen(false)} />
          </>
        )}
      </div>

      <footer className="status-bar">
        <span>{activeTab.entries.length} elemento(s){searchActive ? ' encontrado(s)' : ''}</span>
        {activeTab.selectedPaths.length > 0 && (
          <span>{activeTab.selectedPaths.length} seleccionado(s) · {formatBytes(selectedSize)}</span>
        )}
        {clipboard && (
          <span className="clipboard-status"><Clipboard size={13} />{clipboard.paths.length} listo(s) para {clipboard.operation === 'cut' ? 'mover' : 'copiar'}</span>
        )}
        <span className="status-workspace"><Link2 size={13} />{activeWorkspace?.name ?? 'Sin workspace activo'}</span>
      </footer>

      {aboutOpen && (
        <div className="modal-backdrop" onMouseDown={() => setAboutOpen(false)}>
          <section className="modal about-modal" role="dialog" aria-modal="true" aria-label="About Workspace Files" onMouseDown={(event) => event.stopPropagation()}>
            <header className="modal-header">
              <h2>About Workspace Files</h2>
              <button className="icon-button" onClick={() => setAboutOpen(false)} aria-label="Close"><X size={18} /></button>
            </header>
            <div className="modal-body about-content">
              <img src={logoUrl} alt="Workspace Files logo" />
              <h3>Workspace Files <small>v1.0.0</small></h3>
              <p>Created by Sandor Clavijo in Bolivia.</p>
              <p>Built to provide a focused, safe, and practical file management experience for Windows users, with workspaces, search, previews, and everyday file operations in one place.</p>
              <p>Thank you for supporting independent software made in Bolivia.</p>
              <button className="github-link" type="button" onClick={() => void api.openExternal('https://github.com/sandorclavijo/workspace-files')}>View the project on GitHub</button>
            </div>
            <footer className="modal-footer"><button className="button primary" onClick={() => setAboutOpen(false)}>Close</button></footer>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="modal-backdrop" onMouseDown={() => setSettingsOpen(false)}>
          <section className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings" onMouseDown={(event) => event.stopPropagation()}>
            <header className="modal-header">
              <h2>Settings</h2>
              <button className="icon-button" onClick={() => setSettingsOpen(false)} aria-label="Close"><X size={18} /></button>
            </header>
            <div className="modal-body settings-content">
              <label>Application name <input className="dialog-input" maxLength={15} value={appName} onChange={(event) => setAppName(event.target.value.slice(0, 15))} /></label>
              <small className="settings-hint">Maximum 15 characters.</small>
              <label>Language
                <select className="dialog-input" value={language} onChange={(event) => setLanguage(event.target.value as 'es' | 'en')}>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </label>
              <h3>Keyboard shortcuts</h3>
              <label>Global search <input className="dialog-input" value={shortcuts.search} onChange={(event) => setShortcuts((current) => ({ ...current, search: event.target.value }))} /></label>
              <label>Command palette <input className="dialog-input" value={shortcuts.palette} onChange={(event) => setShortcuts((current) => ({ ...current, palette: event.target.value }))} /></label>
              <label>New tab <input className="dialog-input" value={shortcuts.newTab} onChange={(event) => setShortcuts((current) => ({ ...current, newTab: event.target.value }))} /></label>
              <small className="settings-hint">Settings are saved automatically. Shortcut customization will be applied to commands in a future update.</small>
              <button className="github-link settings-github-link" type="button" onClick={() => void api.openExternal('https://github.com/sandorclavijo/workspace-files')}>GitHub repository · sandorclavijo/workspace-files</button>
            </div>
            <footer className="modal-footer"><button className="button primary" onClick={() => setSettingsOpen(false)}>Done</button></footer>
          </section>
        </div>
      )}

      {contextMenu && <ContextMenu x={contextMenu.x} y={contextMenu.y} items={contextItems} onClose={() => setContextMenu(null)} />}

      {dialog?.kind === 'name' && (
        <NameDialog
          key={`${dialog.action}-${dialog.nodeId ?? dialog.parentId ?? dialog.path ?? dialog.fileType?.kind ?? 'new'}`}
          title={dialog.title}
          description={dialog.description}
          initialValue={dialog.initialValue}
          confirmLabel={dialog.confirmLabel}
          onConfirm={(value) => handleNameConfirm(dialog, value)}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === 'confirm' && (
        <ConfirmDialog
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirmLabel}
          danger={dialog.danger}
          onConfirm={dialog.onConfirm}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === 'properties' && (
        <PropertiesDialog title={dialog.title} properties={dialog.properties} onClose={() => setDialog(null)} />
      )}

      {dialog?.kind === 'global-search' && (
        <GlobalSearchDialog
          shortcuts={workspaceShortcuts}
          workspaceName={activeWorkspace?.name ?? 'Workspace actual'}
          currentPath={activeTab.path}
          savedSearches={activeWorkspace?.savedSearches ?? []}
          initialQuery={dialog.initialQuery}
          initialFilters={dialog.initialFilters}
          onSaveSearch={(name, query, filters) => saveSearch(name, query, filters)}
          onDeleteSearch={(id) => deleteSearch(id)}
          onClose={() => setDialog(null)}
          onOpenEntry={(entry) => {
            setDialog(null);
            void openEntry(entry);
          }}
          onRevealEntry={(entry) => void revealPath(entry.path)}
        />
      )}

      {dialog?.kind === 'metadata' && (
        <MetadataDialog
          path={dialog.path}
          name={dialog.name}
          metadata={activeWorkspace?.pathMetadata[normalizeWorkspacePath(dialog.path)]}
          onSave={savePathMetadata}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === 'command-palette' && (
        <CommandPalette items={commandItems} onClose={() => setDialog(null)} />
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div className={`toast ${toast.tone}`} key={toast.id}>
            {toast.tone === 'error' ? <Info size={17} /> : toast.tone === 'success' ? <Link2 size={17} /> : <Paintbrush size={17} />}
            <span>{toast.message}</span>
            <button onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))} aria-label="Cerrar aviso"><X size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

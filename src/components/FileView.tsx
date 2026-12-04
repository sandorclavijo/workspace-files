import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Gauge,
  CalendarDays,
  FileType2,
  FolderOpen,
  FolderTree,
  HardDrive,
  RotateCw,
  Scaling,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import {
  DEFAULT_DETAIL_COLUMNS,
  DEFAULT_DETAIL_COLUMN_WIDTHS,
  DETAIL_COLUMN_KEYS,
  DETAIL_COLUMN_MAX_WIDTH,
  DETAIL_COLUMN_MIN_WIDTH,
  type DetailColumn,
  type DetailColumnKey,
  type DetailColumnWidths,
  type EntryMediaDetails,
  type FileSortKey,
  type FileSystemEntry,
  type ViewMode,
} from '../../shared/types';
import { FILE_PATHS_MIME } from '../lib/dnd';
import { fileTypeLabel, formatBytes, formatDate, formatDimensions, formatDuration } from '../lib/format';
import { ContextMenu } from './ContextMenu';
import { EntryIcon } from './EntryIcon';
import { EntryThumbnail } from './EntryThumbnail';

const DETAIL_COLUMN_LABELS: Record<DetailColumn, string> = {
  modified: 'Fecha de modificación',
  type: 'Tipo',
  size: 'Tamaño',
  created: 'Fecha de creación',
  dimensions: 'Dimensiones',
  duration: 'Duración',
  path: 'Ruta de acceso',
};

const DETAIL_COLUMN_ICONS: Record<DetailColumn, LucideIcon> = {
  modified: CalendarDays,
  type: FileType2,
  size: HardDrive,
  created: CalendarDays,
  dimensions: Scaling,
  duration: Timer,
  path: FolderTree,
};

interface FileViewProps {
  entries: FileSystemEntry[];
  viewMode: ViewMode;
  showThumbnails: boolean;
  sortKey: FileSortKey;
  sortAscending: boolean;
  detailColumns: DetailColumn[];
  detailColumnWidths: DetailColumnWidths;
  mediaDetails: Record<string, EntryMediaDetails>;
  onSort: (key: FileSortKey, ascending?: boolean) => void;
  onToggleDetailColumn: (column: DetailColumn) => void;
  onResetDetailColumns: () => void;
  onColumnWidthChange: (column: DetailColumnKey, width: number) => void;
  onResetColumnWidths: () => void;
  selectedPaths: string[];
  loading: boolean;
  error: string | null;
  searchActive: boolean;
  onOpen: (entry: FileSystemEntry) => void;
  onSelect: (entry: FileSystemEntry, event: MouseEvent) => void;
  onContextMenu: (event: MouseEvent, entry: FileSystemEntry) => void;
  onMoveEntries: (paths: string[], targetFolder: FileSystemEntry) => void;
  onRetry: () => void;
  directorySizes: Record<string, number>;
  directorySizesLoading: Record<string, boolean>;
  onCalculateDirectorySize: (entry: FileSystemEntry) => void;
}

export function FileView({
  entries,
  viewMode,
  showThumbnails,
  sortKey,
  sortAscending,
  detailColumns,
  detailColumnWidths,
  mediaDetails,
  onSort,
  onToggleDetailColumn,
  onResetDetailColumns,
  onColumnWidthChange,
  onResetColumnWidths,
  selectedPaths,
  loading,
  error,
  searchActive,
  onOpen,
  onSelect,
  onContextMenu,
  onMoveEntries,
  onRetry,
  directorySizes,
  directorySizesLoading,
  onCalculateDirectorySize,
}: FileViewProps) {
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number } | null>(null);
  const [resizing, setResizing] = useState<{ column: DetailColumnKey; width: number } | null>(null);
  const resizeCleanup = useRef<(() => void) | null>(null);

  useEffect(() => () => resizeCleanup.current?.(), []);

  const visibleColumns = DETAIL_COLUMN_KEYS.filter((column) => detailColumns.includes(column));
  const effectiveWidths = resizing
    ? { ...detailColumnWidths, [resizing.column]: resizing.width }
    : detailColumnWidths;

  const sortedEntries = useMemo(() => {
    const direction = sortAscending ? 1 : -1;
    const valueFor = (entry: FileSystemEntry): string | number => {
      if (sortKey === 'type') return fileTypeLabel(entry.name, entry.kind, entry.extension);
      if (sortKey === 'path') return entry.path;
      if (sortKey === 'dimensions') {
        const details = mediaDetails[entry.path];
        return details?.width && details.height ? details.width * details.height : -1;
      }
      if (sortKey === 'duration') {
        return mediaDetails[entry.path]?.durationSeconds ?? -1;
      }
      return entry[sortKey];
    };
    return [...entries].sort((first, second) => {
      const firstIsFolder = first.kind !== 'file';
      const secondIsFolder = second.kind !== 'file';
      if (firstIsFolder !== secondIsFolder) {
        return firstIsFolder ? -1 : 1;
      }
      const firstValue = valueFor(first);
      const secondValue = valueFor(second);
      if (typeof firstValue === 'number' && typeof secondValue === 'number') {
        return (firstValue - secondValue) * direction;
      }
      return String(firstValue).localeCompare(String(secondValue), 'es', { numeric: true }) * direction;
    });
  }, [entries, mediaDetails, sortAscending, sortKey]);

  const changeSort = (key: FileSortKey) => onSort(key);

  const dragPaths = (entry: FileSystemEntry): string[] =>
    selectedPaths.includes(entry.path) ? selectedPaths : [entry.path];

  const handleDrop = (event: DragEvent, targetFolder?: FileSystemEntry) => {
    event.preventDefault();
    setDropFolder(null);
    if (!targetFolder) return;
    const rawPaths = event.dataTransfer.getData(FILE_PATHS_MIME);
    const paths = rawPaths ? JSON.parse(rawPaths) as string[] : [];
    if (paths.length) onMoveEntries(paths.filter((itemPath) => itemPath !== targetFolder.path), targetFolder);
  };

  const sortIcon = (key: FileSortKey) => {
    if (sortKey !== key) return null;
    return sortAscending ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  };

  const detailGridTemplate = [
    `${effectiveWidths.name}px`,
    ...visibleColumns.map((column) => `${effectiveWidths[column]}px`),
  ].join(' ');
  const detailTableWidth = effectiveWidths.name +
    visibleColumns.reduce((total, column) => total + effectiveWidths[column], 0);
  const isDefaultColumnSet = DEFAULT_DETAIL_COLUMNS.length === detailColumns.length
    && DEFAULT_DETAIL_COLUMNS.every((column) => detailColumns.includes(column));
  const isDefaultColumnWidths = (Object.keys(DEFAULT_DETAIL_COLUMN_WIDTHS) as DetailColumnKey[])
    .every((column) => detailColumnWidths[column] === DEFAULT_DETAIL_COLUMN_WIDTHS[column]);
  const tableStyle = viewMode === 'details'
    ? { gridTemplateColumns: detailGridTemplate, minWidth: `${detailTableWidth}px` }
    : undefined;
  const openColumnMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setColumnMenu({ x: event.clientX, y: event.clientY });
  };

  const startResize = (event: MouseEvent, column: DetailColumnKey) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = detailColumnWidths[column];
    const clampWidth = (clientX: number) => Math.max(
      DETAIL_COLUMN_MIN_WIDTH,
      Math.min(DETAIL_COLUMN_MAX_WIDTH, Math.round(startWidth + clientX - startX)),
    );
    const handleMove = (moveEvent: globalThis.MouseEvent) => {
      setResizing({ column, width: clampWidth(moveEvent.clientX) });
    };
    const handleUp = (upEvent: globalThis.MouseEvent) => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      resizeCleanup.current = null;
      setResizing(null);
      onColumnWidthChange(column, clampWidth(upEvent.clientX));
    };
    resizeCleanup.current?.();
    resizeCleanup.current = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    setResizing({ column, width: startWidth });
  };

  const resetColumnWidth = (event: MouseEvent, column: DetailColumnKey) => {
    event.preventDefault();
    event.stopPropagation();
    onColumnWidthChange(column, DEFAULT_DETAIL_COLUMN_WIDTHS[column]);
  };

  const renderColumnValue = (entry: FileSystemEntry, column: DetailColumn): string => {
    const details = mediaDetails[entry.path];
    switch (column) {
      case 'modified':
        return formatDate(entry.modified);
      case 'type':
        return fileTypeLabel(entry.name, entry.kind, entry.extension);
      case 'size':
        return entry.kind === 'file'
          ? formatBytes(entry.size)
          : directorySizesLoading[entry.path]
            ? 'Calculando…'
            : directorySizes[entry.path] !== undefined
              ? formatBytes(directorySizes[entry.path])
              : '';
      case 'created':
        return formatDate(entry.created);
      case 'dimensions':
        return entry.kind === 'file' ? formatDimensions(details?.width, details?.height) : '';
      case 'duration':
        return entry.kind === 'file' && details?.durationSeconds !== undefined
          ? formatDuration(details.durationSeconds)
          : '';
      case 'path':
        return entry.path;
    }
  };

  const columnResizer = (column: DetailColumnKey, label: string) => (
    <span
      className="column-resizer"
      role="separator"
      aria-label={`Ajustar el ancho de ${label}`}
      title="Arrastra para ajustar el ancho; doble clic para restablecer"
      onMouseDown={(event) => startResize(event, column)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => resetColumnWidth(event, column)}
    />
  );

  if (loading) {
    return (
      <div className="file-view loading-view" aria-label="Cargando archivos">
        {Array.from({ length: 12 }, (_, index) => <div className="file-skeleton" key={index} />)}
      </div>
    );
  }

  if (error) {
    return (
      <div className="file-view state-view">
        <FolderOpen size={44} />
        <h2>No se pudo abrir esta ubicación</h2>
        <p>{error}</p>
        <button className="button primary" onClick={onRetry}><RotateCw size={15} />Reintentar</button>
      </div>
    );
  }

  if (!entries.length) {
    return (
      <div className="file-view state-view">
        <FolderOpen size={44} />
        <h2>{searchActive ? 'No se encontraron resultados' : 'Esta carpeta está vacía'}</h2>
        <p>{searchActive ? 'Prueba con otro nombre o busca desde una carpeta más específica.' : 'Puedes crear una carpeta desde el menú Nuevo.'}</p>
      </div>
    );
  }

  return (
    <div
      className={`file-view ${viewMode}-view`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onSelect({ path: '', name: '', kind: 'file', extension: '', size: 0, modified: '', created: '' }, event);
      }}
    >
      {viewMode === 'grid' ? (
        <div className={`file-grid ${showThumbnails ? 'thumbnails-enabled' : ''}`}>
          {sortedEntries.map((entry) => (
            <div
              key={entry.path}
              className={`file-tile ${showThumbnails ? 'thumbnail-mode' : ''} ${selectedPaths.includes(entry.path) ? 'selected' : ''}`}
              data-testid="file-entry"
              data-path={entry.path}
              role="button"
              tabIndex={0}
              draggable
              onClick={(event) => onSelect(entry, event)}
              onDoubleClick={() => onOpen(entry)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen(entry);
                }
              }}
              onContextMenu={(event) => onContextMenu(event, entry)}
              onDragStart={(event) => {
                const paths = dragPaths(entry);
                event.dataTransfer.setData(FILE_PATHS_MIME, JSON.stringify(paths));
                event.dataTransfer.effectAllowed = 'copyMove';
              }}
              onDragOver={(event) => {
                if (entry.kind === 'folder' && event.dataTransfer.types.includes(FILE_PATHS_MIME)) {
                  event.preventDefault();
                  setDropFolder(entry.path);
                }
              }}
              onDragLeave={() => setDropFolder(null)}
              onDrop={(event) => handleDrop(event, entry.kind === 'folder' ? entry : undefined)}
              title={entry.name}
            >
              {showThumbnails ? (
                <div className={`file-tile-thumbnail-wrap ${dropFolder === entry.path ? 'drop-folder' : ''}`}>
                  <EntryThumbnail entry={entry} />
                </div>
              ) : (
                <div className={`file-tile-icon ${dropFolder === entry.path ? 'drop-folder' : ''}`}>
                  <EntryIcon kind={entry.kind} extension={entry.extension} size={44} />
                </div>
              )}
              <span className="file-tile-name">{entry.name}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="file-table">
          <div
            className={`file-table-header ${viewMode === 'list' ? 'list-mode' : ''}`}
            style={tableStyle}
            onContextMenu={viewMode === 'details' ? openColumnMenu : undefined}
            title={viewMode === 'details' ? 'Clic derecho para mostrar u ocultar columnas' : undefined}
          >
            <button onClick={() => changeSort('name')}>
              Nombre {sortIcon('name')}
              {viewMode === 'details' && columnResizer('name', 'Nombre')}
            </button>
            {viewMode === 'details' && visibleColumns.map((column) => (
              <button key={column} onClick={() => changeSort(column)}>
                {DETAIL_COLUMN_LABELS[column]} {sortIcon(column)}
                {columnResizer(column, DETAIL_COLUMN_LABELS[column])}
              </button>
            ))}
          </div>
          {sortedEntries.map((entry) => (
            <div
              key={entry.path}
              className={`file-table-row ${viewMode === 'list' ? 'list-mode' : ''} ${selectedPaths.includes(entry.path) ? 'selected' : ''} ${dropFolder === entry.path ? 'drop-folder' : ''}`}
              style={tableStyle}
              data-testid="file-entry"
              data-path={entry.path}
              role="button"
              tabIndex={0}
              draggable
              onClick={(event) => onSelect(entry, event)}
              onDoubleClick={() => onOpen(entry)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen(entry);
                }
              }}
              onContextMenu={(event) => onContextMenu(event, entry)}
              onDragStart={(event) => {
                const paths = dragPaths(entry);
                event.dataTransfer.setData(FILE_PATHS_MIME, JSON.stringify(paths));
                event.dataTransfer.effectAllowed = 'copyMove';
              }}
              onDragOver={(event) => {
                if (entry.kind === 'folder' && event.dataTransfer.types.includes(FILE_PATHS_MIME)) {
                  event.preventDefault();
                  setDropFolder(entry.path);
                }
              }}
              onDragLeave={() => setDropFolder(null)}
              onDrop={(event) => handleDrop(event, entry.kind === 'folder' ? entry : undefined)}
              title={entry.name}
            >
              <div className="file-name-cell">
                <EntryIcon kind={entry.kind} extension={entry.extension} size={20} />
                <span>{entry.name}</span>
              </div>
              {viewMode === 'details' && visibleColumns.map((column) => (
                <span key={column} className={column === 'size' && entry.kind !== 'file' ? 'folder-size-cell' : undefined}>
                  {renderColumnValue(entry, column)}
                  {column === 'size' && entry.kind !== 'file' && (
                    <button className="folder-size-button" type="button" onClick={(event) => { event.stopPropagation(); onCalculateDirectorySize(entry); }} title={directorySizesLoading[entry.path] ? 'Calculating folder size' : directorySizes[entry.path] !== undefined ? 'Recalculate folder size' : 'Calculate folder size'} aria-label="Calculate folder size">
                      <Gauge size={14} className={directorySizesLoading[entry.path] ? 'spin' : ''} />
                    </button>
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      {columnMenu && (
        <ContextMenu
          x={columnMenu.x}
          y={columnMenu.y}
          onClose={() => setColumnMenu(null)}
          items={[
            { label: 'Nombre', checked: true, disabled: true },
            { separator: true },
            ...DETAIL_COLUMN_KEYS.map((column) => ({
              label: DETAIL_COLUMN_LABELS[column],
              icon: DETAIL_COLUMN_ICONS[column],
              checked: detailColumns.includes(column),
              onClick: () => onToggleDetailColumn(column),
            })),
            { separator: true },
            { label: 'Restablecer columnas', icon: RotateCw, disabled: isDefaultColumnSet, onClick: onResetDetailColumns },
            { label: 'Restablecer anchos de columna', icon: RotateCw, disabled: isDefaultColumnWidths, onClick: onResetColumnWidths },
          ]}
        />
      )}
    </div>
  );
}

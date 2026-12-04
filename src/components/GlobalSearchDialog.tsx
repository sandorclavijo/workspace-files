import { useEffect, useMemo, useState } from 'react';
import { Bookmark, ExternalLink, Search, X } from 'lucide-react';
import type {
  ElectronAPI,
  FileSystemEntry,
  GlobalSearchFilters,
  GlobalSearchResult,
  SavedSearch,
  WorkspaceShortcut,
} from '../../shared/types';
import { fileTypeLabel, formatBytes, formatDate } from '../lib/format';
import { EntryIcon } from './EntryIcon';
import { Modal } from './Modal';

interface GlobalSearchDialogProps {
  shortcuts: WorkspaceShortcut[];
  workspaceName: string;
  currentPath: string;
  savedSearches: SavedSearch[];
  initialQuery?: string;
  initialFilters?: GlobalSearchFilters;
  onSaveSearch: (name: string, query: string, filters: GlobalSearchFilters) => void;
  onDeleteSearch: (id: string) => void;
  onClose: () => void;
  onOpenEntry: (entry: FileSystemEntry) => void;
  onRevealEntry: (entry: FileSystemEntry) => void;
}

const defaultFilters: GlobalSearchFilters = {
  scope: 'computer',
  kind: 'all',
  extensions: '',
  modified: 'any',
  content: false,
};

export function GlobalSearchDialog({
  shortcuts,
  workspaceName,
  currentPath,
  savedSearches,
  initialQuery = '',
  initialFilters,
  onSaveSearch,
  onDeleteSearch,
  onClose,
  onOpenEntry,
  onRevealEntry,
}: GlobalSearchDialogProps) {
  const api = window.electronAPI as ElectronAPI;
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState<GlobalSearchFilters>(initialFilters ?? defaultFilters);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [result, setResult] = useState<GlobalSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = query.trim().length >= 2;

  const beginSave = () => {
    setSaveOpen(true);
    setSaveName(query.trim() || 'Nueva búsqueda');
  };

  const submitSave = () => {
    if (!saveOpen || !saveName.trim()) return;
    onSaveSearch(saveName, query, filters);
    setSaveOpen(false);
    setSaveName('');
  };

  const runSavedSearch = (search: SavedSearch) => {
    setQuery(search.query);
    setFilters(search.filters);
    setSaveOpen(false);
  };

  useEffect(() => {
    setResult(null);
    setError(null);
    if (!ready) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timeout = window.setTimeout(() => {
      void api.searchGlobal(query, filters, shortcuts, currentPath)
        .then((searchResult) => {
          if (!cancelled) setResult(searchResult);
        })
        .catch((searchError: unknown) => {
          if (!cancelled) setError(searchError instanceof Error ? searchError.message : 'La búsqueda falló.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      void api.cancelGlobalSearch();
    };
  }, [api, currentPath, filters, query, ready, shortcuts]);

  const status = useMemo(() => {
    if (!ready) return 'Escribe al menos 2 caracteres para buscar.';
    if (loading) return 'Buscando en el equipo…';
    if (error) return error;
    if (!result) return '';
    const parts = [`${result.entries.length} resultado(s)`, `${result.scanned} elemento(s) revisado(s)`];
    if (result.truncated) parts.push('límite de búsqueda alcanzado');
    if (result.contentLimitReached) parts.push('límite de búsqueda en contenido alcanzado');
    if (result.errors) parts.push(`${result.errors} ubicación(es) no disponible(s)`);
    if (result.cancelled) parts.push('búsqueda cancelada');
    return parts.join(' · ');
  }, [error, loading, ready, result]);

  return (
    <Modal
      title="Búsqueda global"
      className="global-search-modal"
      onClose={onClose}
      footer={
        <>
          <span className="global-search-shortcut">Ctrl+Mayús+F</span>
          <button className="button" onClick={onClose}>Cerrar</button>
        </>
      }
    >
      <div className="global-search-field">
        <Search size={17} />
        <input
          autoFocus
          data-testid="global-search-input"
          className="dialog-input"
          placeholder="Buscar archivos y carpetas por nombre o ruta…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="global-search-filters">
        <label>
          <span>Buscar en</span>
          <select
            aria-label="Ámbito de búsqueda"
            value={filters.scope}
            onChange={(event) => setFilters((current) => ({ ...current, scope: event.target.value as GlobalSearchFilters['scope'] }))}
          >
            <option value="computer">Este equipo</option>
            <option value="workspace">Workspace: {workspaceName}</option>
          </select>
        </label>
        <label>
          <span>Tipo</span>
          <select
            aria-label="Tipo de resultado"
            value={filters.kind}
            onChange={(event) => setFilters((current) => ({ ...current, kind: event.target.value as GlobalSearchFilters['kind'] }))}
          >
            <option value="all">Todo</option>
            <option value="folders">Carpetas</option>
            <option value="files">Archivos</option>
            <option value="documents">Documentos</option>
            <option value="images">Imágenes</option>
          </select>
        </label>
        <label>
          <span>Extensión</span>
          <input
            aria-label="Filtrar por extensión"
            className="dialog-input"
            placeholder="pdf, docx, txt"
            value={filters.extensions}
            onChange={(event) => setFilters((current) => ({ ...current, extensions: event.target.value }))}
          />
        </label>
        <label>
          <span>Modificado</span>
          <select
            aria-label="Filtrar por fecha"
            value={filters.modified}
            onChange={(event) => setFilters((current) => ({ ...current, modified: event.target.value as GlobalSearchFilters['modified'] }))}
          >
            <option value="any">Cualquier fecha</option>
            <option value="today">Hoy</option>
            <option value="7days">Últimos 7 días</option>
            <option value="30days">Últimos 30 días</option>
          </select>
        </label>
      </div>
      <label className="global-search-content-toggle">
        <input
          type="checkbox"
          data-testid="content-search-toggle"
          checked={filters.content}
          onChange={(event) => setFilters((current) => ({ ...current, content: event.target.checked }))}
        />
        <span>
          Buscar también dentro del contenido
          <small>Texto de archivos y documentos (DOCX, XLSX, PPTX, ODF, RTF y PDF). Puede tardar más.</small>
        </span>
      </label>
      <div className="global-search-status" aria-live="polite">{status}</div>
      <div className="saved-search-actions">
        <button className="button" data-testid="save-search" disabled={!ready} onClick={beginSave}>
          <Bookmark size={14} /> Guardar búsqueda
        </button>
      </div>
      {saveOpen && (
        <form
          className="saved-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            submitSave();
          }}
        >
          <input
            autoFocus
            className="dialog-input"
            data-testid="saved-search-name"
            value={saveName}
            maxLength={80}
            onChange={(event) => setSaveName(event.target.value)}
          />
          <button className="button primary" type="submit" disabled={!saveName.trim()}>Guardar</button>
        </form>
      )}
      {savedSearches.length > 0 && (
        <div className="saved-search-list" aria-label="Búsquedas guardadas">
          {savedSearches.map((search) => (
            <div className="saved-search-chip" key={search.id} data-testid="saved-search">
              <button type="button" onClick={() => runSavedSearch(search)} title={search.query}>
                <Bookmark size={12} />
                <span>{search.name}</span>
              </button>
              <button
                type="button"
                aria-label={`Eliminar búsqueda ${search.name}`}
                onClick={() => onDeleteSearch(search.id)}
              ><X size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="global-search-results">
        {result?.entries.map((entry) => (
          <div
            className="global-search-result"
            key={entry.path}
            data-testid="global-search-result"
            data-path={entry.path}
            role="button"
            tabIndex={0}
            onDoubleClick={() => onOpenEntry(entry)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onOpenEntry(entry);
            }}
          >
            <EntryIcon kind={entry.kind} extension={entry.extension} size={22} />
            <div className="global-search-result-main">
              <strong title={entry.name}>
                {entry.name}
                {entry.matchedInContent && <em className="content-match-badge">en contenido</em>}
              </strong>
              <span title={entry.path}>{entry.path}</span>
            </div>
            <div className="global-search-result-meta">
              <span>{fileTypeLabel(entry.name, entry.kind, entry.extension)}</span>
              <span>{entry.kind === 'file' ? formatBytes(entry.size) : formatDate(entry.modified)}</span>
            </div>
            <button
              className="icon-button"
              title="Mostrar en la carpeta"
              aria-label={`Mostrar ${entry.name} en la carpeta`}
              onClick={(event) => {
                event.stopPropagation();
                onRevealEntry(entry);
              }}
            ><ExternalLink size={15} /></button>
          </div>
        ))}
        {ready && !loading && !error && result?.entries.length === 0 && (
          <div className="global-search-empty">No se encontraron resultados con estos filtros.</div>
        )}
      </div>
    </Modal>
  );
}

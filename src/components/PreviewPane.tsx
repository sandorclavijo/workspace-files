import { useEffect, useState } from 'react';
import { FileSearch, X } from 'lucide-react';
import type { ElectronAPI, FilePreview, FileSystemEntry } from '../../shared/types';
import { fileTypeLabel, formatBytes, formatDate } from '../lib/format';
import { EntryIcon } from './EntryIcon';

interface PreviewPaneProps {
  entry: FileSystemEntry | null;
  onClose: () => void;
}

export function PreviewPane({ entry, onClose }: PreviewPaneProps) {
  const api = window.electronAPI as ElectronAPI;
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setPreview(null);
    if (!entry || entry.kind !== 'file') {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void api.getPreview(entry.path)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPreview({
            kind: 'unavailable',
            message: error instanceof Error ? error.message : 'No se pudo cargar la vista previa.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, entry]);

  return (
    <aside className="preview-pane" data-testid="preview-pane" aria-label="Panel de vista previa">
      <header className="preview-header">
        <span>Vista previa</span>
        <button className="icon-button" onClick={onClose} aria-label="Cerrar vista previa"><X size={16} /></button>
      </header>
      {!entry ? (
        <div className="preview-empty">
          <FileSearch size={34} />
          <strong>Selecciona un elemento</strong>
          <span>Aquí verás la vista previa y los detalles del archivo.</span>
        </div>
      ) : (
        <>
          <div className="preview-item-heading">
            <EntryIcon kind={entry.kind} extension={entry.extension} size={34} />
            <div>
              <strong title={entry.name}>{entry.name}</strong>
              <span>{fileTypeLabel(entry.name, entry.kind, entry.extension)}</span>
            </div>
          </div>
          <div className="preview-content">
            {loading && <div className="preview-loading">Cargando vista previa…</div>}
            {!loading && preview?.kind === 'image' && (
              <div className="preview-image-wrap">
                <img data-testid="preview-image" src={preview.dataUrl} alt={entry.name} draggable={false} />
                <span>{preview.width} × {preview.height}</span>
              </div>
            )}
            {!loading && preview?.kind === 'text' && (
              <>
                <pre data-testid="preview-text">{preview.content}</pre>
                {preview.truncated && <span className="preview-note">Se muestra solo una parte del contenido.</span>}
                {preview.note && <span className="preview-note">{preview.note}</span>}
              </>
            )}
            {!loading && preview?.kind === 'unavailable' && (
              <div className="preview-unavailable">
                <EntryIcon kind={entry.kind} extension={entry.extension} size={48} />
                <span>{preview.message}</span>
              </div>
            )}
            {!loading && !preview && entry.kind !== 'file' && (
              <div className="preview-unavailable">
                <EntryIcon kind={entry.kind} extension={entry.extension} size={48} />
                <span>Abre esta carpeta para explorar su contenido.</span>
              </div>
            )}
          </div>
          <dl className="preview-metadata">
            <div><dt>Ubicación</dt><dd title={entry.path}>{entry.path}</dd></div>
            <div><dt>Tamaño</dt><dd>{entry.kind === 'file' ? formatBytes(entry.size) : '—'}</dd></div>
            <div><dt>Modificado</dt><dd>{formatDate(entry.modified)}</dd></div>
            <div><dt>Creado</dt><dd>{formatDate(entry.created)}</dd></div>
          </dl>
        </>
      )}
    </aside>
  );
}

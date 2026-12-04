import { useState } from 'react';
import { StickyNote, Tag } from 'lucide-react';
import { WORKSPACE_LIMITS, type PathMetadata } from '../../shared/types';
import { Modal } from './Modal';

interface MetadataDialogProps {
  path: string;
  name: string;
  metadata?: PathMetadata;
  onSave: (path: string, tags: string[], note: string) => void;
  onClose: () => void;
}

export function MetadataDialog({ path, name, metadata, onSave, onClose }: MetadataDialogProps) {
  const [tags, setTags] = useState(metadata?.tags.join(', ') ?? '');
  const [note, setNote] = useState(metadata?.note ?? '');

  const submit = () => {
    onSave(path, tags.split(','), note);
    onClose();
  };

  return (
    <Modal
      title="Etiquetas y notas"
      className="metadata-modal"
      onClose={onClose}
      footer={
        <>
          <button className="button" onClick={onClose}>Cancelar</button>
          <button className="button primary" data-testid="metadata-save" onClick={submit}>Guardar</button>
        </>
      }
    >
      <div className="metadata-path">
        <Tag size={16} />
        <div>
          <strong>{name}</strong>
          <span title={path}>{path}</span>
        </div>
      </div>
      <label className="metadata-field">
        <span>Etiquetas</span>
        <input
          autoFocus
          className="dialog-input"
          data-testid="metadata-tags"
          value={tags}
          maxLength={500}
          placeholder="cliente, urgente, factura"
          onChange={(event) => setTags(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit();
          }}
        />
        <small>Separa las etiquetas con comas. Máximo {WORKSPACE_LIMITS.tagsPerPath} etiquetas por ruta.</small>
      </label>
      <label className="metadata-field">
        <span><StickyNote size={13} /> Nota</span>
        <textarea
          className="dialog-input metadata-note"
          data-testid="metadata-note"
          value={note}
          maxLength={WORKSPACE_LIMITS.noteLength}
          placeholder="Contexto, recordatorios o detalles de este elemento…"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
    </Modal>
  );
}

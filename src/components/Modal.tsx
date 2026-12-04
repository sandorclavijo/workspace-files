import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { PathProperties } from '../../shared/types';
import { fileTypeLabel, formatBytes, formatDate } from '../lib/format';

interface ModalProps {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  className?: string;
}

export function Modal({ title, children, footer, onClose, className = '' }: ModalProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section
        className={`modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        <footer className="modal-footer">{footer}</footer>
      </section>
    </div>
  );
}

interface NameDialogProps {
  title: string;
  description?: string;
  initialValue?: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void | Promise<void>;
  onClose: () => void;
}

export function NameDialog({
  title,
  description,
  initialValue = '',
  confirmLabel = 'Guardar',
  onConfirm,
  onClose,
}: NameDialogProps) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(value);
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'No se pudo completar la operación.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="button" onClick={onClose}>Cancelar</button>
          <button className="button primary" data-testid="dialog-confirm" disabled={busy || !value.trim()} onClick={() => void submit()}>
            {busy ? 'Guardando…' : confirmLabel}
          </button>
        </>
      }
    >
      {description && <p className="dialog-description">{description}</p>}
      <input
        ref={inputRef}
        className="dialog-input"
        data-testid="dialog-input"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit();
        }}
      />
      {error && <p className="dialog-error">{error}</p>}
    </Modal>
  );
}

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Aceptar',
  danger = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'No se pudo completar la operación.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="button" onClick={onClose}>Cancelar</button>
          <button className={`button ${danger ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void submit()}>
            {busy ? 'Procesando…' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="dialog-description">{description}</p>
      {error && <p className="dialog-error">{error}</p>}
    </Modal>
  );
}

export function PropertiesDialog({
  title,
  properties,
  onClose,
}: {
  title: string;
  properties: PathProperties[];
  onClose: () => void;
}) {
  const totalSize = properties.reduce((total, item) => total + item.size, 0);
  const first = properties[0];
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<button className="button primary" onClick={onClose}>Aceptar</button>}
    >
      <div className="properties-hero">
        <div className="properties-icon">{first?.name.slice(0, 1).toUpperCase() || '?'}</div>
        <div>
          <strong>{properties.length === 1 ? first.name : `${properties.length} elementos`}</strong>
          <span>{properties.length === 1 ? fileTypeLabel(first.name, first.kind, first.extension) : 'Selección múltiple'}</span>
        </div>
      </div>
      <dl className="properties-list">
        {properties.length === 1 && (
          <>
            <div><dt>Ubicación</dt><dd>{first.location}</dd></div>
            <div><dt>Tamaño</dt><dd>{formatBytes(first.size)}</dd></div>
            <div><dt>Modificado</dt><dd>{formatDate(first.modified)}</dd></div>
            <div><dt>Creado</dt><dd>{formatDate(first.created)}</dd></div>
          </>
        )}
        {properties.length > 1 && (
          <>
            <div><dt>Elementos</dt><dd>{properties.length}</dd></div>
            <div><dt>Tamaño total</dt><dd>{formatBytes(totalSize)}</dd></div>
          </>
        )}
      </dl>
    </Modal>
  );
}

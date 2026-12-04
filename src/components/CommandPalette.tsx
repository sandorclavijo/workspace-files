import { useEffect, useMemo, useState } from 'react';
import { Command, type LucideIcon } from 'lucide-react';
import { Modal } from './Modal';

export interface CommandPaletteItem {
  id: string;
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  items: CommandPaletteItem[];
  onClose: () => void;
}

function normalizeCommandText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function CommandPalette({ items, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const filteredItems = useMemo(() => {
    const queryText = normalizeCommandText(query.trim());
    if (!queryText) return items.slice(0, 60);
    return items.filter((item) => normalizeCommandText(
      `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''}`,
    ).includes(queryText)).slice(0, 60);
  }, [items, query]);
  const activeIndex = Math.min(selectedIndex, Math.max(0, filteredItems.length - 1));

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const runItem = (item: CommandPaletteItem | undefined) => {
    if (!item || item.disabled) return;
    onClose();
    item.run();
  };

  return (
    <Modal
      title="Paleta de comandos"
      className="command-palette-modal"
      onClose={onClose}
      footer={<span className="command-palette-hint">↑ ↓ para navegar · Enter para ejecutar · Esc para cerrar</span>}
    >
      <div className="command-palette-field">
        <Command size={17} />
        <input
          autoFocus
          className="dialog-input"
          data-testid="command-palette-input"
          placeholder="Escribe un comando, búsqueda guardada o archivo reciente…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setSelectedIndex((index) => filteredItems.length ? (index + 1) % filteredItems.length : 0);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setSelectedIndex((index) => filteredItems.length ? (index - 1 + filteredItems.length) % filteredItems.length : 0);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              runItem(filteredItems[activeIndex]);
            }
          }}
        />
      </div>
      <div className="command-palette-list" role="listbox" aria-label="Comandos">
        {filteredItems.map((item, index) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`command-palette-item ${index === activeIndex ? 'active' : ''}`}
              data-testid="command-palette-item"
              data-command-id={item.id}
              role="option"
              aria-selected={index === activeIndex}
              disabled={item.disabled}
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => runItem(item)}
            >
              <Icon size={17} />
              <span className="command-palette-item-main">
                <strong>{item.title}</strong>
                {item.subtitle && <span title={item.subtitle}>{item.subtitle}</span>}
              </span>
              {item.shortcut && <kbd>{item.shortcut}</kbd>}
            </button>
          );
        })}
        {!filteredItems.length && <div className="command-palette-empty">No hay comandos que coincidan.</div>}
      </div>
    </Modal>
  );
}

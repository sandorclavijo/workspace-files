import { useEffect, useRef } from 'react';
import { Check, ChevronRight, type LucideIcon } from 'lucide-react';

export interface ContextMenuItem {
  label?: string;
  icon?: LucideIcon;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  separator?: boolean;
  checked?: boolean;
  children?: ContextMenuItem[];
  onClick?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

function MenuItems({ items, onClose }: { items: ContextMenuItem[]; onClose: () => void }) {
  return (
    <>
      {items.map((item, index) => {
        if (item.separator) return <div className="menu-separator" key={`separator-${index}`} />;
        const Icon = item.icon;
        return (
          <div className={`menu-entry ${item.children ? 'has-submenu' : ''}`} key={`${item.label}-${index}`}>
            <button
              className={`menu-item ${item.danger ? 'danger' : ''}`}
              role="menuitem"
              disabled={item.disabled}
              aria-haspopup={item.children ? 'menu' : undefined}
              aria-checked={item.checked}
              onClick={() => {
                if (item.children) return;
                item.onClick?.();
                onClose();
              }}
            >
              <span className="menu-icon">{item.checked ? <Check size={15} /> : Icon && <Icon size={16} />}</span>
              <span>{item.label}</span>
              {item.children
                ? <ChevronRight className="menu-arrow" size={14} />
                : item.shortcut && <kbd>{item.shortcut}</kbd>}
            </button>
            {item.children && (
              <div className="context-menu context-submenu" role="menu">
                <MenuItems items={item.children} onClose={onClose} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = () => onClose();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', keydown);
    menuRef.current?.focus();
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', keydown);
    };
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 250);
  const top = Math.min(y, window.innerHeight - items.length * 34 - 20);

  return (
    <div
      ref={menuRef}
      className="context-menu"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      tabIndex={-1}
      role="menu"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <MenuItems items={items} onClose={onClose} />
    </div>
  );
}

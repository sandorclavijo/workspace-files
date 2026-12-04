import { FolderKanban, Minus, Plus, Square, X } from 'lucide-react';
import type { ElectronAPI } from '../../shared/types';
import { pathDisplayName } from '../lib/format';
import logoUrl from '../assets/file-workspace-logo.png';

export interface BrowserTabSummary {
  id: string;
  path: string;
}

interface TitleBarProps {
  tabs: BrowserTabSummary[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  appName: string;
}

export function TitleBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  appName,
}: TitleBarProps) {
  const api = window.electronAPI as ElectronAPI;
  return (
    <header className="title-bar">
      <div className="brand" title={appName}>
        <img className="brand-logo" src={logoUrl} alt="" />
        <span>{appName}</span>
      </div>
      <div className="tab-strip">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`browser-tab ${tab.id === activeTabId ? 'active' : ''}`}
            onClick={() => onSelectTab(tab.id)}
            onAuxClick={(event) => {
              if (event.button === 1) onCloseTab(tab.id);
            }}
          >
            <FolderKanban size={14} />
            <span>{pathDisplayName(tab.path)}</span>
            <button
              className="tab-close"
              aria-label={`Cerrar ${pathDisplayName(tab.path)}`}
              onClick={(event) => {
                event.stopPropagation();
                onCloseTab(tab.id);
              }}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        <button className="new-tab-button" onClick={onNewTab} title="Nueva pestaña (Ctrl+T)" aria-label="Nueva pestaña">
          <Plus size={16} />
        </button>
      </div>
      <div className="window-controls">
        <button onClick={() => api.minimizeWindow()} aria-label="Minimizar"><Minus size={15} /></button>
        <button onClick={() => api.maximizeWindow()} aria-label="Maximizar"><Square size={12} /></button>
        <button className="window-close" onClick={() => api.closeWindow()} aria-label="Cerrar ventana"><X size={16} /></button>
      </div>
    </header>
  );
}

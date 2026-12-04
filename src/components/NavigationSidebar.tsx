import { ChevronDown, Clock3, Download, FileText, Folder, HardDrive, Home, Image, Info, Link2, Monitor } from 'lucide-react';
import { ROOT_PATH, type FileSystemEntry, type RecentEntry } from '../../shared/types';
import { EntryIcon } from './EntryIcon';

interface NavigationSidebarProps {
  roots: FileSystemEntry[];
  currentPath: string;
  recents: RecentEntry[];
  onNavigate: (path: string) => void;
  onOpenRecent: (recent: RecentEntry) => void;
  onAddCurrentFolder: () => void;
  canAddCurrentFolder: boolean;
  onAbout: () => void;
}

const quickAccessIcons = {
  Escritorio: Monitor,
  Descargas: Download,
  Documentos: FileText,
  Imágenes: Image,
};

export function NavigationSidebar({ roots, currentPath, recents, onNavigate, onOpenRecent, onAddCurrentFolder, canAddCurrentFolder, onAbout }: NavigationSidebarProps) {
  const drives = roots.filter((entry) => entry.kind === 'drive');
  const quickAccess = roots.filter((entry) => entry.kind === 'special');

  return (
    <aside className="navigation-sidebar">
      <div className="navigation-content">
      <button
        className={`navigation-item ${currentPath === ROOT_PATH ? 'active' : ''}`}
        onClick={() => onNavigate(ROOT_PATH)}
      >
        <Home size={17} />
        <span>Inicio</span>
      </button>
      <div className="navigation-section-title">
        <span>Acceso rápido</span>
        <button
          type="button"
          className="icon-button"
          data-testid="add-current-folder"
          disabled={!canAddCurrentFolder}
          onClick={onAddCurrentFolder}
          title="Añadir la carpeta actual al workspace como acceso directo (sin moverla)"
          aria-label="Añadir carpeta actual al workspace"
        >
          <Link2 size={13} />
        </button>
      </div>
      {quickAccess.map((entry) => {
        const Icon = quickAccessIcons[entry.name as keyof typeof quickAccessIcons] || Folder;
        return (
          <button
            key={entry.path}
            className={`navigation-item ${currentPath === entry.path ? 'active' : ''}`}
            onClick={() => onNavigate(entry.path)}
          >
            <Icon size={17} />
            <span>{entry.name}</span>
          </button>
        );
      })}
      {recents.length > 0 && (
        <>
          <div className="navigation-section-title">Recientes</div>
          {recents.slice(0, 8).map((recent) => (
            <button
              key={recent.path}
              className={`navigation-item navigation-recent ${currentPath === recent.path ? 'active' : ''}`}
              onClick={() => onOpenRecent(recent)}
              title={recent.path}
            >
              {recent.kind === 'folder'
                ? <Folder size={16} />
                : <EntryIcon kind="file" extension={recent.extension} size={16} />}
              <span>{recent.name}</span>
              <Clock3 size={11} className="navigation-recent-clock" />
            </button>
          ))}
        </>
      )}
      <div className="navigation-section-title with-chevron">
        <span>Este equipo</span>
        <ChevronDown size={13} />
      </div>
      {drives.map((entry) => (
        <button
          key={entry.path}
          className={`navigation-item ${currentPath === entry.path ? 'active' : ''}`}
          onClick={() => onNavigate(entry.path)}
          title={entry.path}
        >
          <EntryIcon kind="drive" size={17} />
          <span>{entry.name}</span>
        </button>
      ))}
      {!drives.length && (
        <div className="navigation-loading">
          <HardDrive size={15} />
          <span>Buscando unidades…</span>
        </div>
      )}
      </div>
      <button className="about-link" type="button" onClick={onAbout}>
        <Info size={15} />
        <span>About / Created by</span>
      </button>
    </aside>
  );
}

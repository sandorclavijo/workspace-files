import { useState, type DragEvent, type MouseEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderKanban,
  FolderPlus,
  Link2,
  MoreHorizontal,
  Info,
  Moon,
  Plus,
  Settings,
  Sun,
} from 'lucide-react';
import type { PathMetadata, Workspace, WorkspaceGroup, WorkspaceNode, WorkspaceShortcut } from '../../shared/types';
import { normalizeWorkspacePath } from '../../shared/types';
import { FILE_PATHS_MIME, WORKSPACE_NODE_MIME } from '../lib/dnd';

interface WorkspacePanelProps {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  selectedNodeId: string | null;
  pathMetadata: Record<string, PathMetadata>;
  onSelectWorkspace: (id: string) => void;
  onSelectNode: (id: string) => void;
  onToggleNode: (id: string) => void;
  onNewWorkspace: () => void;
  onNewGroup: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenShortcut: (shortcut: WorkspaceShortcut) => void;
  onContextMenu: (event: MouseEvent, id: string) => void;
  onMoveNode: (sourceId: string, targetId: string) => void;
  onDropPaths: (paths: string[], targetId: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSettings: () => void;
  onAbout: () => void;
}

interface RowProps {
  node: WorkspaceNode;
  depth: number;
  activeWorkspaceId: string | null;
  selectedNodeId: string | null;
  pathMetadata: Record<string, PathMetadata>;
  onSelectWorkspace: (id: string) => void;
  onSelectNode: (id: string) => void;
  onToggleNode: (id: string) => void;
  onOpenShortcut: (shortcut: WorkspaceShortcut) => void;
  onContextMenu: (event: MouseEvent, id: string) => void;
  onMoveNode: (sourceId: string, targetId: string) => void;
  onDropPaths: (paths: string[], targetId: string) => void;
}

function WorkspaceNodeRow({
  node,
  depth,
  activeWorkspaceId,
  selectedNodeId,
  pathMetadata,
  onSelectWorkspace,
  onSelectNode,
  onToggleNode,
  onOpenShortcut,
  onContextMenu,
  onMoveNode,
  onDropPaths,
}: RowProps) {
  const [dropTarget, setDropTarget] = useState(false);
  const isGroup = node.type === 'group';
  const isShortcut = node.type === 'shortcut';
  const metadata = isShortcut ? pathMetadata[normalizeWorkspacePath(node.targetPath)] : undefined;

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(false);
    if (!isGroup) return;
    const sourceId = event.dataTransfer.getData(WORKSPACE_NODE_MIME);
    if (sourceId) {
      onMoveNode(sourceId, node.id);
      return;
    }
    const rawPaths = event.dataTransfer.getData(FILE_PATHS_MIME);
    const paths = rawPaths ? JSON.parse(rawPaths) as string[] : [];
    const droppedPaths = [
      ...paths,
      ...Array.from(event.dataTransfer.files)
        .map((file) => window.electronAPI.getDroppedPath(file))
        .filter(Boolean),
    ];
    if (droppedPaths.length) onDropPaths([...new Set(droppedPaths)], node.id);
  };

  return (
    <div
      className={`workspace-row ${isShortcut ? 'is-shortcut' : ''} ${selectedNodeId === node.id ? 'selected' : ''} ${dropTarget ? 'drop-target' : ''}`}
      data-workspace-node-id={node.id}
      style={{ paddingLeft: 8 + depth * 15 }}
      draggable
      onClick={(event) => {
        event.stopPropagation();
        onSelectNode(node.id);
        if (isShortcut) onOpenShortcut(node);
      }}
      onContextMenu={(event) => {
        event.stopPropagation();
        onContextMenu(event, node.id);
      }}
      onDragStart={(event) => {
        event.stopPropagation();
        event.dataTransfer.setData(WORKSPACE_NODE_MIME, node.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(event) => {
        event.stopPropagation();
        if (
          isGroup &&
          (event.dataTransfer.types.includes(WORKSPACE_NODE_MIME) ||
          event.dataTransfer.types.includes(FILE_PATHS_MIME) ||
          event.dataTransfer.types.includes('Files'))
        ) {
          event.preventDefault();
          event.dataTransfer.dropEffect = event.dataTransfer.types.includes(WORKSPACE_NODE_MIME) ? 'move' : 'copy';
          setDropTarget(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(false);
      }}
      onDrop={handleDrop}
      title={isShortcut ? `${node.targetPath}${metadata?.note ? `\n${metadata.note}` : ''}` : node.name}
    >
      <button
        className="tree-chevron"
        aria-label={node.type === 'group' && node.expanded ? 'Contraer' : 'Expandir'}
        onClick={(event) => {
          event.stopPropagation();
          if (isGroup) onToggleNode(node.id);
        }}
        tabIndex={isShortcut ? -1 : 0}
      >
        {node.type !== 'group' ? null : node.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {isGroup ? (
        <Folder size={16} className="workspace-folder-icon" fill="currentColor" />
      ) : (
        <File size={15} className="workspace-file-icon" />
      )}
      <span className="workspace-row-name">{node.name}</span>
      {isShortcut && <Link2 size={11} className="shortcut-indicator" />}
      {isShortcut && metadata && metadata.tags.length > 0 && (
        <span className="workspace-tag" title={metadata.tags.join(', ')}>
          {metadata.tags[0]}{metadata.tags.length > 1 ? ` +${metadata.tags.length - 1}` : ''}
        </span>
      )}
      {isGroup && node.children.length > 0 && (
        <span className="tree-count">{node.children.length}</span>
      )}
      {isGroup && node.expanded && node.children.map((child) => (
        <WorkspaceNodeRow
          key={child.id}
          node={child}
          depth={depth + 1}
          activeWorkspaceId={activeWorkspaceId}
          selectedNodeId={selectedNodeId}
          pathMetadata={pathMetadata}
          onSelectWorkspace={onSelectWorkspace}
          onSelectNode={onSelectNode}
          onToggleNode={onToggleNode}
          onOpenShortcut={onOpenShortcut}
          onContextMenu={onContextMenu}
          onMoveNode={onMoveNode}
          onDropPaths={onDropPaths}
        />
      ))}
    </div>
  );
}

export function WorkspacePanel({
  workspaces,
  activeWorkspaceId,
  selectedNodeId,
  pathMetadata,
  onSelectWorkspace,
  onSelectNode,
  onToggleNode,
  onNewWorkspace,
  onNewGroup,
  onRename,
  onDelete,
  onOpenShortcut,
  onContextMenu,
  onMoveNode,
  onDropPaths,
  darkMode,
  onToggleDarkMode,
  onSettings,
  onAbout,
}: WorkspacePanelProps) {
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId);

  return (
    <aside className="workspace-panel">
      <div className="panel-heading">
        <div>
          <FolderKanban size={17} />
          <strong>Workspaces</strong>
        </div>
        <div className="panel-actions">
          <button className="icon-button" data-testid="new-workspace" onClick={onNewWorkspace} title="Nuevo workspace" aria-label="Nuevo workspace">
            <Plus size={16} />
          </button>
          <button className="icon-button" data-testid="new-group" onClick={onNewGroup} title="Nuevo grupo" aria-label="Nuevo grupo">
            <FolderPlus size={16} />
          </button>
        </div>
      </div>
      <div className="workspace-selector">
        <FolderKanban size={15} />
        <select
          data-testid="workspace-select"
          aria-label="Workspace activo"
          value={workspace?.id ?? ''}
          disabled={!workspaces.length}
          onChange={(event) => onSelectWorkspace(event.target.value)}
        >
          {!workspaces.length && <option value="">Sin workspaces</option>}
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
          ))}
        </select>
        <button
          type="button"
          className="icon-button"
          data-testid="workspace-options"
          disabled={!workspace}
          onClick={(event) => {
            if (workspace) onContextMenu(event, workspace.id);
          }}
          title="Opciones del workspace"
          aria-label="Opciones del workspace"
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
      <div
        className="workspace-tree"
        data-workspace-container-id={workspace?.id}
        onContextMenu={(event) => {
          if (workspace) onContextMenu(event, workspace.id);
        }}
        onDragOver={(event) => {
          if (workspace && (
            event.dataTransfer.types.includes('Files') ||
            event.dataTransfer.types.includes(FILE_PATHS_MIME) ||
            event.dataTransfer.types.includes(WORKSPACE_NODE_MIME)
          )) {
            event.preventDefault();
          }
        }}
        onDrop={(event) => {
          if (!workspace) return;
          event.preventDefault();
          const sourceId = event.dataTransfer.getData(WORKSPACE_NODE_MIME);
          if (sourceId) {
            onMoveNode(sourceId, workspace.id);
            return;
          }
          const rawPaths = event.dataTransfer.getData(FILE_PATHS_MIME);
          const paths = rawPaths ? JSON.parse(rawPaths) as string[] : [];
          const externalPaths = Array.from(event.dataTransfer.files)
            .map((file) => window.electronAPI.getDroppedPath(file))
            .filter(Boolean);
          onDropPaths([...new Set([...paths, ...externalPaths])], workspace.id);
        }}
      >
        {workspace ? (
          <div className="workspace-children" key={workspace.id}>
            {workspace.children.map((node) => (
              <WorkspaceNodeRow
                key={node.id}
                node={node}
                depth={0}
                activeWorkspaceId={activeWorkspaceId}
                selectedNodeId={selectedNodeId}
                pathMetadata={pathMetadata}
                onSelectWorkspace={onSelectWorkspace}
                onSelectNode={onSelectNode}
                onToggleNode={onToggleNode}
                onOpenShortcut={onOpenShortcut}
                onContextMenu={onContextMenu}
                onMoveNode={onMoveNode}
                onDropPaths={onDropPaths}
              />
            ))}
            {!workspace.children.length && (
              <div className="workspace-empty">
                Arrastra archivos o carpetas aquí para crear accesos directos. No se moverán de su ubicación original.
              </div>
            )}
          </div>
        ) : (
          <div className="workspace-empty">Crea un workspace para organizar tus accesos directos.</div>
        )}
      </div>
      <div className="workspace-preferences">
        <button className="workspace-preference-button" type="button" onClick={onAbout}><Info size={15} /><span>About / Created by</span></button>
        <button className="workspace-preference-button" type="button" onClick={onToggleDarkMode}>{darkMode ? <Sun size={15} /> : <Moon size={15} />}<span>{darkMode ? 'Light mode' : 'Dark mode'}</span></button>
        <button className="workspace-preference-button" type="button" onClick={onSettings}><Settings size={15} /><span>Settings</span></button>
        <div className="app-version">v1.0.0</div>
      </div>
    </aside>
  );
}

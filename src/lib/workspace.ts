import type { Workspace, WorkspaceGroup, WorkspaceNode } from '../../shared/types';

export type WorkspaceContainer = Workspace | WorkspaceGroup;

export interface LocatedNode {
  node: WorkspaceNode;
  parent: WorkspaceContainer;
  workspaceId: string;
}

export function createDefaultWorkspace(): Workspace {
  return {
    id: crypto.randomUUID(),
    type: 'workspace',
    name: 'Mi espacio',
    expanded: true,
    children: [
      {
        id: crypto.randomUUID(),
        type: 'group',
        name: 'General',
        expanded: true,
        children: [],
      },
    ],
    savedSearches: [],
    pathMetadata: {},
    recents: [],
  };
}

export function locateNode(workspaces: Workspace[], id: string): LocatedNode | null {
  for (const workspace of workspaces) {
    const search = (nodes: WorkspaceNode[], parent: WorkspaceContainer): LocatedNode | null => {
      for (const node of nodes) {
        if (node.id === id) return { node, parent, workspaceId: workspace.id };
        if (node.type === 'group') {
          const found = search(node.children, node);
          if (found) return found;
        }
      }
      return null;
    };
    const found = search(workspace.children, workspace);
    if (found) return found;
  }
  return null;
}

export function locateContainer(workspaces: Workspace[], id: string): WorkspaceContainer | null {
  const workspace = workspaces.find((item) => item.id === id);
  if (workspace) return workspace;
  const located = locateNode(workspaces, id);
  return located?.node.type === 'group' ? located.node : null;
}

export function nodeContains(node: WorkspaceNode, id: string): boolean {
  return (
    node.id === id ||
    (node.type === 'group' && node.children.some((child) => nodeContains(child, id)))
  );
}

export function updateNode(
  nodes: WorkspaceNode[],
  id: string,
  updater: (node: WorkspaceNode) => WorkspaceNode,
): WorkspaceNode[] {
  return nodes.map((node) => {
    if (node.id === id) return updater(node);
    if (node.type === 'group') {
      return { ...node, children: updateNode(node.children, id, updater) };
    }
    return node;
  });
}

export function updateWorkspaceNode(
  workspaces: Workspace[],
  id: string,
  updater: (node: WorkspaceNode) => WorkspaceNode,
): Workspace[] {
  return workspaces.map((workspace) =>
    workspace.id === id
      ? workspace
      : { ...workspace, children: updateNode(workspace.children, id, updater) },
  );
}

export function insertIntoContainer(
  workspaces: Workspace[],
  containerId: string,
  node: WorkspaceNode,
): Workspace[] {
  return workspaces.map((workspace) => {
    if (workspace.id === containerId) {
      return { ...workspace, expanded: true, children: [...workspace.children, node] };
    }
    return {
      ...workspace,
      children: updateNode(workspace.children, containerId, (current) =>
        current.type === 'group'
          ? { ...current, expanded: true, children: [...current.children, node] }
          : current,
      ),
    };
  });
}

export function removeWorkspaceNode(
  workspaces: Workspace[],
  id: string,
): { workspaces: Workspace[]; removed: WorkspaceNode | null } {
  let removed: WorkspaceNode | null = null;
  const filterNodes = (nodes: WorkspaceNode[]): WorkspaceNode[] =>
    nodes.reduce<WorkspaceNode[]>((result, node) => {
      if (node.id === id) {
        removed = node;
        return result;
      }
      if (node.type === 'group') {
        result.push({ ...node, children: filterNodes(node.children) });
      } else {
        result.push(node);
      }
      return result;
    }, []);

  return {
    workspaces: workspaces.map((workspace) => ({
      ...workspace,
      children: filterNodes(workspace.children),
    })),
    removed,
  };
}

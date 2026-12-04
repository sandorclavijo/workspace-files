import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ElectronAPI } from '../shared/types.js';

const api: ElectronAPI = {
  listRoots: () => ipcRenderer.invoke('fs:roots'),
  listDirectory: (targetPath) => ipcRenderer.invoke('fs:list', targetPath),
  searchDirectory: (targetPath, query) => ipcRenderer.invoke('fs:search', targetPath, query),
  searchGlobal: (query, filters, shortcuts, priorityPath) =>
    ipcRenderer.invoke('fs:search-global', query, filters, shortcuts, priorityPath),
  cancelGlobalSearch: () => ipcRenderer.invoke('fs:search-global-cancel'),
  getPathSegments: (targetPath) => ipcRenderer.invoke('fs:segments', targetPath),
  getParentPath: (targetPath) => ipcRenderer.invoke('fs:parent', targetPath),
  getFileInfo: (targetPath) => ipcRenderer.invoke('fs:info', targetPath),
  getDirectorySize: (targetPath, refresh) => ipcRenderer.invoke('fs:directory-size', targetPath, refresh),
  getProperties: (paths) => ipcRenderer.invoke('fs:properties', paths),
  getThumbnail: (targetPath) => ipcRenderer.invoke('fs:thumbnail', targetPath),
  getMediaDetails: (paths) => ipcRenderer.invoke('fs:media-details', paths),
  getPreview: (targetPath) => ipcRenderer.invoke('fs:preview', targetPath),
  tryShowNativeProperties: (targetPath) => ipcRenderer.invoke('fs:native-properties', targetPath),
  openPath: (targetPath) => ipcRenderer.invoke('fs:open', targetPath),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  revealPath: (targetPath) => ipcRenderer.invoke('fs:reveal', targetPath),
  openTerminal: (targetPath) => ipcRenderer.invoke('fs:open-terminal', targetPath),
  openWith: (targetPath) => ipcRenderer.invoke('fs:open-with', targetPath),
  createFolder: (parentPath, name) => ipcRenderer.invoke('fs:create-folder', parentPath, name),
  createFile: (parentPath, name, kind) => ipcRenderer.invoke('fs:create-file', parentPath, name, kind),
  renamePath: (targetPath, name) => ipcRenderer.invoke('fs:rename', targetPath, name),
  paste: (paths, targetDirectory, operation) =>
    ipcRenderer.invoke('fs:paste', paths, targetDirectory, operation),
  deletePaths: (paths) => ipcRenderer.invoke('fs:delete', paths),
  getUndoState: () => ipcRenderer.invoke('fs:undo-state'),
  undoLastOperation: () => ipcRenderer.invoke('fs:undo'),
  getWorkspaceState: () => ipcRenderer.invoke('workspace:get'),
  saveWorkspaceState: (state) => ipcRenderer.invoke('workspace:save', state),
  onFlushRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:flush-workspaces', listener);
    return () => ipcRenderer.removeListener('app:flush-workspaces', listener);
  },
  confirmFlush: () => ipcRenderer.send('window:flush-complete'),
  getDroppedPath: (file) => webUtils.getPathForFile(file),
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  maximizeWindow: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),
};

contextBridge.exposeInMainWorld('electronAPI', api);

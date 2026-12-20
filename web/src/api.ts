export interface NodeStatus {
  id: string;
  name: string;
  url: string;
  online: boolean;
  dockerOk: boolean;
  rootDir?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mode: string;
  modTime: string;
}

export interface TrashItem {
  id: string;
  name: string;
  origPath: string;
  isDir: boolean;
  size: number;
  deletedAt: string;
}

export interface DockerPort {
  IP?: string;
  PrivatePort: number;
  PublicPort?: number;
  Type: string;
}

export interface DockerContainer {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Status: string;
  Created: number;
  Ports?: DockerPort[];
  Labels?: Record<string, string>;
}

export interface DockerImage {
  Id: string;
  RepoTags?: string[];
  Size: number;
  Created: number;
}

export interface HostStats {
  cpuPercent: number;
  memTotalBytes: number;
  memUsedBytes: number;
  memPercent: number;
  diskTotal: number;
  diskUsed: number;
  diskPercent: number;
  uptimeSeconds: number;
}

export interface ContainerStatSummary {
  id: string;
  cpuPercent: number;
  memUsage: number;
  memLimit: number;
  memPercent: number;
}

export type ComposeAction = 'up' | 'pull-up' | 'restart' | 'down';
export type ConflictPolicy = 'rename' | 'overwrite' | 'skip';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data.error) msg = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, msg);
  }
  return res.json();
}

export const api = {
  // Auth
  me: () => req<{ authenticated: boolean }>('/api/auth/me'),
  login: (password: string) =>
    req<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }),
  logout: () =>
    req<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Nodes
  listNodes: () => req<{ nodes: NodeStatus[] }>('/api/nodes'),
  addNode: (name: string, url: string, token: string) =>
    req<NodeStatus>('/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, url, token }),
    }),
  deleteNode: (id: string) =>
    req<{ deleted: string }>(`/api/nodes/${id}`, { method: 'DELETE' }),

  // Files (proxied)
  listFiles: (nodeId: string, path: string, signal?: AbortSignal) =>
    req<{ path: string; entries: FileEntry[] }>(
      `/api/nodes/${nodeId}/proxy/files?path=${encodeURIComponent(path)}`,
      { signal }
    ),
  readFile: (nodeId: string, path: string) =>
    req<{ path: string; size: number; content: string }>(
      `/api/nodes/${nodeId}/proxy/files/content?path=${encodeURIComponent(path)}`
    ),
  saveFile: (nodeId: string, path: string, content: string) =>
    req<{ path: string; saved: boolean }>(
      `/api/nodes/${nodeId}/proxy/files/content`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content }),
      }
    ),
  downloadUrl: (nodeId: string, path: string) =>
    `/api/nodes/${nodeId}/proxy/files/download?path=${encodeURIComponent(path)}`,
  previewUrl: (nodeId: string, path: string) =>
    `/api/nodes/${nodeId}/proxy/files/preview?path=${encodeURIComponent(path)}`,
  thumbUrl: (nodeId: string, path: string, width = 320) =>
    `/api/nodes/${nodeId}/proxy/files/thumb?path=${encodeURIComponent(path)}&w=${width}`,
  downloadZipUrl: (nodeId: string, path: string, name?: string) =>
    `/api/nodes/${nodeId}/proxy/files/download-zip?path=${encodeURIComponent(path)}${name ? `&name=${encodeURIComponent(name)}` : ''}`,
  downloadZip: async (nodeId: string, paths: string[], name?: string) => {
    const res = await fetch(`/api/nodes/${nodeId}/proxy/files/download-zip`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, name }),
    });
    if (!res.ok) {
      if (res.status === 404) {
        throw new ApiError(
          404,
          '이 서버의 dockfile-agent가 구버전입니다. Dockge에서 업데이트해 주세요.'
        );
      }
      let msg = `HTTP ${res.status}`;
      try {
        const d = await res.json();
        if (d.error) msg = d.error;
      } catch {
        // ignore
      }
      throw new ApiError(res.status, msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      name ||
      (paths.length === 1
        ? `${paths[0].split('/').filter(Boolean).pop() || 'archive'}.zip`
        : `download-${Date.now()}.zip`);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  searchFiles: (
    nodeId: string,
    path: string,
    q: string,
    ext = '',
    signal?: AbortSignal
  ) =>
    req<{ entries: FileEntry[]; truncated: boolean }>(
      `/api/nodes/${nodeId}/proxy/files/search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(q)}&ext=${encodeURIComponent(ext)}`,
      { signal }
    ),
  moveToTrash: (nodeId: string, paths: string[]) =>
    req<{ trashed: TrashItem[] }>(`/api/nodes/${nodeId}/proxy/files/trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    }),
  listTrash: (nodeId: string) =>
    req<{ items: TrashItem[] }>(`/api/nodes/${nodeId}/proxy/files/trash`),
  restoreTrash: (nodeId: string, ids: string[]) =>
    req<{ restored: string[] }>(`/api/nodes/${nodeId}/proxy/files/trash/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),
  deleteTrash: (nodeId: string, opts: { id?: string; all?: boolean }) =>
    req<unknown>(
      opts.all
        ? `/api/nodes/${nodeId}/proxy/files/trash?all=true`
        : `/api/nodes/${nodeId}/proxy/files/trash?id=${encodeURIComponent(opts.id || '')}`,
      { method: 'DELETE' }
    ),
  createShareLink: (nodeId: string, path: string, expiresHours = 24) =>
    req<{ token: string; path: string; expiresAt: string }>('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId, path, expiresHours }),
    }),
  transferBetweenNodes: (payload: {
    sourceNodeId: string;
    sourcePath: string;
    targetNodeId: string;
    targetDir: string;
    conflict: ConflictPolicy;
  }) =>
    req<{ uploaded: string[] }>('/api/nodes/transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  mkdir: (nodeId: string, path: string) =>
    req<{ path: string }>(`/api/nodes/${nodeId}/proxy/files/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }),
  renameFile: (
    nodeId: string,
    from: string,
    to: string,
    conflict: ConflictPolicy = 'rename'
  ) =>
    req<{ path: string }>(`/api/nodes/${nodeId}/proxy/files/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, conflict }),
    }),
  copyFiles: (
    nodeId: string,
    sources: string[],
    destDir: string,
    conflict: ConflictPolicy = 'rename'
  ) =>
    req<{ paths: string[] }>(`/api/nodes/${nodeId}/proxy/files/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources, destDir, conflict }),
    }),
  moveFiles: (
    nodeId: string,
    sources: string[],
    destDir: string,
    conflict: ConflictPolicy = 'rename'
  ) =>
    req<{ paths: string[] }>(`/api/nodes/${nodeId}/proxy/files/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources, destDir, conflict }),
    }),
  deleteFile: (nodeId: string, path: string) =>
    req<{ deleted: string }>(
      `/api/nodes/${nodeId}/proxy/files?path=${encodeURIComponent(path)}`,
      { method: 'DELETE' }
    ),
  deleteFilesBatch: (nodeId: string, paths: string[]) =>
    req<{ deleted: string[] }>(`/api/nodes/${nodeId}/proxy/files/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    }),

  // Resumable Chunked Upload API
  initChunkUpload: (
    nodeId: string,
    payload: {
      targetDir: string;
      relativePath: string;
      fileName: string;
      totalSize: number;
      conflict: ConflictPolicy;
    },
    signal?: AbortSignal
  ) =>
    req<{
      uploadId?: string;
      chunkSize?: number;
      offset?: number;
      skipped?: boolean;
      path?: string;
    }>(`/api/nodes/${nodeId}/proxy/files/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    }),

  uploadChunk: (
    nodeId: string,
    uploadId: string,
    offset: number,
    chunk: Blob,
    signal?: AbortSignal
  ) =>
    req<{ uploadId: string; received: number; written: number }>(
      `/api/nodes/${nodeId}/proxy/files/uploads/${encodeURIComponent(uploadId)}/chunk?offset=${offset}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: chunk,
        signal,
      }
    ),

  completeChunkUpload: (
    nodeId: string,
    uploadId: string,
    signal?: AbortSignal
  ) =>
    req<{ completed?: boolean; skipped?: boolean; path: string; size?: number }>(
      `/api/nodes/${nodeId}/proxy/files/uploads/${encodeURIComponent(uploadId)}/complete`,
      {
        method: 'POST',
        signal,
      }
    ),

  abortChunkUpload: (nodeId: string, uploadId: string) =>
    req<{ aborted: string }>(
      `/api/nodes/${nodeId}/proxy/files/uploads/${encodeURIComponent(uploadId)}`,
      { method: 'DELETE' }
    ),

  // Docker (proxied)
  listContainers: (nodeId: string) =>
    req<DockerContainer[]>(`/api/nodes/${nodeId}/proxy/docker/containers`),
  containerAction: (
    nodeId: string,
    containerId: string,
    action: 'start' | 'stop' | 'restart'
  ) =>
    req<{ ok: boolean }>(
      `/api/nodes/${nodeId}/proxy/docker/containers/${containerId}/${action}`,
      { method: 'POST' }
    ),
  removeContainer: (nodeId: string, containerId: string, force = false) =>
    req<{ deleted: string }>(
      `/api/nodes/${nodeId}/proxy/docker/containers/${containerId}?force=${force}`,
      { method: 'DELETE' }
    ),
  updateContainer: async (
    nodeId: string,
    containerId: string,
    onChunk: (text: string) => void
  ) => {
    const res = await fetch(
      `/api/nodes/${nodeId}/proxy/docker/containers/${containerId}/update`,
      {
        method: 'POST',
        credentials: 'include',
      }
    );
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const d = await res.json();
        if (d.error) msg = d.error;
      } catch {
        // ignore
      }
      throw new ApiError(res.status, msg);
    }
    if (!res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk(decoder.decode(value, { stream: true }));
    }
  },
  containerLogsUrl: (nodeId: string, containerId: string, tail = 200) =>
    `/api/nodes/${nodeId}/proxy/docker/containers/${containerId}/logs?follow=true&tail=${tail}`,
  listImages: (nodeId: string) =>
    req<DockerImage[]>(`/api/nodes/${nodeId}/proxy/docker/images`),
  removeImage: (nodeId: string, imageId: string, force = false) =>
    req<unknown>(
      `/api/nodes/${nodeId}/proxy/docker/images/${encodeURIComponent(imageId)}?force=${force}`,
      { method: 'DELETE' }
    ),

  // Resource Monitoring
  getHostStats: (nodeId: string) =>
    req<HostStats>(`/api/nodes/${nodeId}/proxy/stats/host`),
  getAllContainerStats: (nodeId: string) =>
    req<{ stats: Record<string, ContainerStatSummary> }>(
      `/api/nodes/${nodeId}/proxy/docker/stats`
    ),

  // Docker Exec WebSocket URL
  containerExecWsUrl: (nodeId: string, containerId: string, shell = '/bin/sh') => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/api/nodes/${nodeId}/proxy/docker/containers/${containerId}/exec?shell=${encodeURIComponent(shell)}`;
  },

  // Docker Compose Streaming Runner
  runCompose: async (
    nodeId: string,
    path: string,
    action: ComposeAction,
    onChunk: (text: string) => void
  ) => {
    const res = await fetch(`/api/nodes/${nodeId}/proxy/compose/run`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, action }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const d = await res.json();
        if (d.error) msg = d.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    if (!res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk(decoder.decode(value, { stream: true }));
    }
  },
};

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

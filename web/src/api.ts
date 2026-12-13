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
      // ignore
    }
    throw new Error(msg);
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
  listFiles: (nodeId: string, path: string) =>
    req<{ path: string; entries: FileEntry[] }>(
      `/api/nodes/${nodeId}/proxy/files?path=${encodeURIComponent(path)}`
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
  uploadFiles: async (nodeId: string, path: string, files: FileList) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('file', f));
    return req<{ uploaded: string[] }>(
      `/api/nodes/${nodeId}/proxy/files/upload?path=${encodeURIComponent(path)}`,
      { method: 'POST', body: form }
    );
  },
  mkdir: (nodeId: string, path: string) =>
    req<{ path: string }>(`/api/nodes/${nodeId}/proxy/files/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }),
  renameFile: (nodeId: string, from: string, to: string) =>
    req<{ path: string }>(`/api/nodes/${nodeId}/proxy/files/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to }),
    }),
  deleteFile: (nodeId: string, path: string) =>
    req<{ deleted: string }>(
      `/api/nodes/${nodeId}/proxy/files?path=${encodeURIComponent(path)}`,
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
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

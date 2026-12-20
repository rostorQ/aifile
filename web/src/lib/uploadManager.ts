import { api, ApiError, ConflictPolicy } from '../api';

export type TransferStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'completed'
  | 'skipped'
  | 'error'
  | 'canceled';

export interface TransferItem {
  id: string;
  nodeId: string;
  targetDir: string;
  relativePath: string;
  fileName: string;
  totalSize: number;
  uploadedBytes: number;
  status: TransferStatus;
  speedBps: number;
  etaSeconds: number | null;
  error?: string;
  conflict: ConflictPolicy;
}

interface InternalTask {
  item: TransferItem;
  file: File;
  uploadId?: string;
  chunkSize: number;
  controller?: AbortController;
  autoPausedByNetwork?: boolean;
}

export interface DroppedFile {
  file: File;
  relativePath: string;
}

type Listener = (items: TransferItem[]) => void;

const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024; // 4MB
const MAX_CONCURRENT = 3;
const MAX_CHUNK_RETRIES = 3;

let taskCounter = 0;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

/**
 * Recursively extracts files and folder paths from a drag-and-drop DataTransfer.
 */
export async function extractDroppedFiles(
  dataTransfer: DataTransfer
): Promise<DroppedFile[]> {
  const results: DroppedFile[] = [];
  const items = Array.from(dataTransfer.items || []);

  const readEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      const relPath = prefix ? `${prefix}/${file.name}` : file.name;
      results.push({ file, relativePath: relPath });
      return;
    }

    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;

      // readEntries may return batches of 100; loop until empty
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        if (batch.length === 0) break;
        for (const child of batch) {
          await readEntry(child, nextPrefix);
        }
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const webkitEntry =
      typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (webkitEntry) {
      usedEntries = true;
      await readEntry(webkitEntry, '');
    }
  }

  if (!usedEntries && dataTransfer.files.length > 0) {
    for (const file of Array.from(dataTransfer.files)) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      results.push({ file, relativePath: rel });
    }
  }

  return results;
}

/**
 * Decoupled resumable chunked upload queue manager.
 */
export class UploadQueueManager {
  private tasks = new Map<string, InternalTask>();
  private listeners = new Set<Listener>();
  private activeCount = 0;
  private onNodeComplete?: (nodeId: string, targetDir: string) => void;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => this.handleNetworkOffline());
      window.addEventListener('online', () => this.handleNetworkOnline());
    }
  }

  private handleNetworkOffline() {
    let changed = false;
    for (const task of this.tasks.values()) {
      if (task.item.status === 'uploading' || task.item.status === 'queued') {
        task.autoPausedByNetwork = true;
        task.item.status = 'paused';
        task.item.speedBps = 0;
        task.item.etaSeconds = null;
        task.item.error = '네트워크 전환/오프라인 감지 — 복구 시 자동 재개됩니다.';
        task.controller?.abort();
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  private handleNetworkOnline() {
    let resumed = false;
    for (const task of this.tasks.values()) {
      if (task.item.status === 'paused' && task.autoPausedByNetwork) {
        task.autoPausedByNetwork = false;
        task.item.status = 'queued';
        task.item.error = undefined;
        resumed = true;
      }
    }
    if (resumed) {
      this.emit();
      this.pump();
    }
  }

  setCompletionHandler(cb: (nodeId: string, targetDir: string) => void) {
    this.onNodeComplete = cb;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): TransferItem[] {
    return Array.from(this.tasks.values()).map((t) => ({ ...t.item }));
  }

  private emit() {
    const snap = this.snapshot();
    this.listeners.forEach((l) => l(snap));
  }

  enqueue(
    nodeId: string,
    targetDir: string,
    files: DroppedFile[],
    conflict: ConflictPolicy
  ) {
    for (const { file, relativePath } of files) {
      const id = `tx_${Date.now()}_${++taskCounter}`;
      const cleanRel = relativePath.replace(/^\/+/, '') || file.name;
      const item: TransferItem = {
        id,
        nodeId,
        targetDir,
        relativePath: cleanRel,
        fileName: file.name,
        totalSize: file.size,
        uploadedBytes: 0,
        status: 'queued',
        speedBps: 0,
        etaSeconds: null,
        conflict,
      };
      this.tasks.set(id, {
        item,
        file,
        chunkSize: DEFAULT_CHUNK_SIZE,
      });
    }
    this.emit();
    this.pump();
  }

  pause(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.item.status === 'uploading' || task.item.status === 'queued') {
      task.autoPausedByNetwork = false;
      task.item.status = 'paused';
      task.item.speedBps = 0;
      task.item.etaSeconds = null;
      task.controller?.abort();
      this.emit();
    }
  }

  resume(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.item.status === 'paused') {
      task.autoPausedByNetwork = false;
      task.item.status = 'queued';
      task.item.error = undefined;
      this.emit();
      this.pump();
    }
  }

  retry(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.item.status === 'error' || task.item.status === 'canceled') {
      task.item.status = 'queued';
      task.item.error = undefined;
      task.item.speedBps = 0;
      task.item.etaSeconds = null;
      this.emit();
      this.pump();
    }
  }

  cancel(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;
    const prevUploadId = task.uploadId;
    task.item.status = 'canceled';
    task.item.speedBps = 0;
    task.item.etaSeconds = null;
    task.controller?.abort();
    task.uploadId = undefined;
    task.item.uploadedBytes = 0;
    this.emit();

    if (prevUploadId) {
      void api.abortChunkUpload(task.item.nodeId, prevUploadId).catch(() => {});
    }
  }

  clearFinished() {
    for (const [id, t] of this.tasks.entries()) {
      if (
        t.item.status === 'completed' ||
        t.item.status === 'skipped' ||
        t.item.status === 'canceled'
      ) {
        this.tasks.delete(id);
      }
    }
    this.emit();
  }

  private pump() {
    while (this.activeCount < MAX_CONCURRENT) {
      const next = Array.from(this.tasks.values()).find(
        (t) => t.item.status === 'queued'
      );
      if (!next) break;
      this.activeCount++;
      void this.runTask(next).finally(() => {
        this.activeCount--;
        this.pump();
      });
    }
  }

  private async runTask(task: InternalTask) {
    const { item, file } = task;
    const controller = new AbortController();
    task.controller = controller;
    item.status = 'uploading';
    item.error = undefined;
    this.emit();

    try {
      // 1. Initialize upload session if not already initialized (supports resume!)
      if (!task.uploadId) {
        const initRes = await api.initChunkUpload(
          item.nodeId,
          {
            targetDir: item.targetDir,
            relativePath: item.relativePath,
            fileName: item.fileName,
            totalSize: item.totalSize,
            conflict: item.conflict,
          },
          controller.signal
        );

        if (initRes.skipped) {
          item.status = 'skipped';
          item.uploadedBytes = item.totalSize;
          item.speedBps = 0;
          item.etaSeconds = 0;
          this.emit();
          return;
        }

        if (!initRes.uploadId) {
          throw new Error('Failed to initialize upload session');
        }
        task.uploadId = initRes.uploadId;
        task.chunkSize = initRes.chunkSize || DEFAULT_CHUNK_SIZE;
        item.uploadedBytes = initRes.offset || 0;
      }

      // 2. Upload chunks sequentially from current offset
      let offset = item.uploadedBytes;
      while (offset < item.totalSize) {
        if (controller.signal.aborted) {
          return;
        }
        const end = Math.min(offset + task.chunkSize, item.totalSize);
        const blob = file.slice(offset, end);
        const chunkStarted = performance.now();

        let attempt = 0;
        while (true) {
          try {
            await api.uploadChunk(
              item.nodeId,
              task.uploadId,
              offset,
              blob,
              controller.signal
            );
            break;
          } catch (err) {
            if (controller.signal.aborted) return;
            // If browser went offline mid-chunk, auto-pause and wait for online event
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              task.autoPausedByNetwork = true;
              item.status = 'paused';
              item.speedBps = 0;
              item.etaSeconds = null;
              item.error = '네트워크 연결 대기 중 — 복구 시 자동 재개됩니다.';
              this.emit();
              return;
            }
            // Session expired on server -> reset uploadId so user can retry cleanly
            if (err instanceof ApiError && err.status === 404) {
              task.uploadId = undefined;
              item.uploadedBytes = 0;
              throw new Error('업로드 세션이 만료되었습니다. 재시도해 주세요.');
            }
            // Non-retryable storage/permission errors
            if (err instanceof ApiError && (err.status === 507 || err.status === 403 || err.status === 400)) {
              throw err;
            }
            attempt++;
            if (attempt >= MAX_CHUNK_RETRIES) {
              throw err;
            }
            await sleep(500 * Math.pow(2, attempt - 1), controller.signal);
          }
        }

        const elapsedSec = Math.max(0.05, (performance.now() - chunkStarted) / 1000);
        const chunkBytes = end - offset;
        offset = end;
        item.uploadedBytes = offset;
        item.speedBps = chunkBytes / elapsedSec;
        const remaining = item.totalSize - offset;
        item.etaSeconds = item.speedBps > 0 ? Math.ceil(remaining / item.speedBps) : null;
        this.emit();
      }

      // 3. Complete upload (handles 0-byte files too)
      const doneRes = await api.completeChunkUpload(
        item.nodeId,
        task.uploadId,
        controller.signal
      );
      task.uploadId = undefined;
      item.status = doneRes.skipped ? 'skipped' : 'completed';
      item.uploadedBytes = item.totalSize;
      item.speedBps = 0;
      item.etaSeconds = 0;
      this.emit();
      this.onNodeComplete?.(item.nodeId, item.targetDir);
    } catch (err) {
      if (controller.signal.aborted) {
        // Paused or canceled explicitly — status already updated
        return;
      }
      item.status = 'error';
      item.speedBps = 0;
      item.etaSeconds = null;
      item.error = err instanceof Error ? err.message : '업로드 실패';
      this.emit();
    } finally {
      task.controller = undefined;
    }
  }
}

export const uploadQueue = new UploadQueueManager();

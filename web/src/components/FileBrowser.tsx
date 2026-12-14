import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ClipboardPaste,
  Download,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  FolderUp,
  Home,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, ComposeAction, ConflictPolicy, FileEntry, formatBytes } from '../api';
import {
  extractDroppedFiles,
  TransferItem,
  uploadQueue,
} from '../lib/uploadManager';
import { TransferDrawer } from './TransferDrawer';
import { ContextMenu } from './ContextMenu';

interface Props {
  nodeId: string;
}

type SortField = 'name' | 'size' | 'modTime';
type SortOrder = 'asc' | 'desc';

interface ClipboardState {
  mode: 'copy' | 'cut';
  paths: string[];
  sourceNodeId: string;
}

const ROW_HEIGHT = 44;
const OVERSCAN = 8;

function isComposeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    (lower.includes('compose') ||
      lower === 'docker-compose.yml' ||
      lower === 'docker-compose.yaml') &&
    (lower.endsWith('.yml') || lower.endsWith('.yaml'))
  );
}

export const FileBrowser: React.FC<Props> = ({ nodeId }) => {
  const [currentPath, setCurrentPath] = useState('/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  // Search & Sort
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>('rename');

  // Selection, Inline Rename, Clipboard, Context Menu
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entry: FileEntry | null;
  } | null>(null);

  // Drag & Drop overlay
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0);

  // Transfer Queue state
  const [transfers, setTransfers] = useState<TransferItem[]>([]);

  // Text editor modal state
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [saving, setSaving] = useState(false);

  // Compose runner modal state
  const [composePath, setComposePath] = useState<string | null>(null);
  const [composeOutput, setComposeOutput] = useState('');
  const [composeRunning, setComposeRunning] = useState(false);

  // Virtual scrolling state
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  // Refs for inputs & cancellation
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;

  const showToast = useCallback((text: string, type: 'info' | 'error' = 'info') => {
    setToast({ text, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Debounce search input (150ms)
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim().toLowerCase()), 150);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Load directory with AbortController to prevent stale overwrites
  const loadDir = useCallback(
    async (path: string) => {
      listAbortRef.current?.abort();
      const ctrl = new AbortController();
      listAbortRef.current = ctrl;

      setLoading(true);
      setError(null);
      try {
        const res = await api.listFiles(nodeId, path, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setCurrentPath(res.path);
        setEntries(res.entries);
        setSelectedPaths(new Set());
        setLastSelectedIdx(null);
        setRenamingPath(null);
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
          setScrollTop(0);
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setError(e instanceof Error ? e.message : '디렉터리를 불러오지 못했습니다.');
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [nodeId]
  );

  useEffect(() => {
    setCurrentPath('/');
    setSearchInput('');
    setSearchQuery('');
    setClipboard(null);
    void loadDir('/');
    return () => {
      listAbortRef.current?.abort();
    };
  }, [nodeId, loadDir]);

  // Subscribe to global upload queue and auto-refresh on completion
  useEffect(() => {
    const unsub = uploadQueue.subscribe(setTransfers);
    uploadQueue.setCompletionHandler((completedNodeId, targetDir) => {
      if (completedNodeId === nodeId && targetDir === currentPathRef.current) {
        void loadDir(currentPathRef.current);
      }
    });
    return () => {
      unsub();
    };
  }, [nodeId, loadDir]);

  // Observe scroll container viewport height for virtualizer
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((list) => {
      for (const item of list) {
        setViewportHeight(item.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Filtered and sorted entries
  const visibleEntries = useMemo(() => {
    const filtered = searchQuery
      ? entries.filter((e) => e.name.toLowerCase().includes(searchQuery))
      : entries;

    return [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
      } else if (sortField === 'size') {
        cmp = a.size - b.size;
      } else {
        cmp = new Date(a.modTime).getTime() - new Date(b.modTime).getTime();
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [entries, searchQuery, sortField, sortOrder]);

  // Virtual scrolling window calculation
  const totalHeight = visibleEntries.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    visibleEntries.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const windowedEntries = visibleEntries.slice(startIndex, endIndex);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  // Focus & select stem (excluding extension) on inline rename start
  const startInlineRename = useCallback((entry: FileEntry) => {
    setRenamingPath(entry.path);
    setRenameValue(entry.name);
    setSelectedPaths(new Set([entry.path]));
    requestAnimationFrame(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      const dotIdx = !entry.isDir ? entry.name.lastIndexOf('.') : -1;
      if (dotIdx > 0) {
        input.setSelectionRange(0, dotIdx);
      } else {
        input.select();
      }
    });
  }, []);

  // Commit inline rename with Optimistic UI + rollback on error
  const commitInlineRename = useCallback(async () => {
    if (!renamingPath) return;
    const trimmed = renameValue.trim();
    const targetEntry = entries.find((e) => e.path === renamingPath);
    setRenamingPath(null);

    if (!targetEntry || !trimmed || trimmed === targetEntry.name) return;
    if (trimmed.includes('/') || trimmed.includes('\\')) {
      showToast('파일 이름에 슬래시(/, \\)를 사용할 수 없습니다.', 'error');
      return;
    }

    const parent = currentPath === '/' ? '' : currentPath;
    const newPath = `${parent}/${trimmed}`;
    const prevEntries = entries;

    // Optimistic update
    setEntries((prev) =>
      prev.map((e) =>
        e.path === targetEntry.path ? { ...e, name: trimmed, path: newPath } : e
      )
    );
    setSelectedPaths(new Set([newPath]));

    try {
      await api.renameFile(nodeId, targetEntry.path, newPath, conflictPolicy);
    } catch (e) {
      setEntries(prevEntries);
      setSelectedPaths(new Set([targetEntry.path]));
      showToast(e instanceof Error ? e.message : '이름 변경 실패', 'error');
    }
  }, [renamingPath, renameValue, entries, currentPath, nodeId, conflictPolicy, showToast]);

  const handleOpen = useCallback(
    async (entry: FileEntry) => {
      if (entry.isDir) {
        void loadDir(entry.path);
        return;
      }
      try {
        const res = await api.readFile(nodeId, entry.path);
        setEditingPath(res.path);
        setEditorContent(res.content);
      } catch (e) {
        showToast(e instanceof Error ? e.message : '파일을 열 수 없습니다.', 'error');
      }
    },
    [nodeId, loadDir, showToast]
  );

  const handleDownload = useCallback(
    (entry: FileEntry) => {
      const a = document.createElement('a');
      a.href = api.downloadUrl(nodeId, entry.path);
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    },
    [nodeId]
  );

  const handleSaveEditor = async () => {
    if (!editingPath) return;
    setSaving(true);
    try {
      await api.saveFile(nodeId, editingPath, editorContent);
      setEditingPath(null);
      showToast('파일을 저장했습니다.');
      void loadDir(currentPath);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '저장 실패', 'error');
    } finally {
      setSaving(false);
    }
  };

  const runComposeAction = async (path: string, action: ComposeAction) => {
    setComposePath(path);
    setComposeOutput('');
    setComposeRunning(true);
    try {
      await api.runCompose(nodeId, path, action, (chunk) => {
        setComposeOutput((prev) => prev + chunk);
      });
    } catch (e) {
      setComposeOutput(
        (prev) => prev + `\n[ERROR] ${e instanceof Error ? e.message : 'Compose 실행 실패'}\n`
      );
    } finally {
      setComposeRunning(false);
    }
  };

  const handleDeleteSelected = useCallback(async () => {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    const label =
      paths.length === 1 ? paths[0] : `${paths.length}개 항목`;
    if (!confirm(`정말 삭제하시겠습니까?\n${label}`)) return;

    const prevEntries = entries;
    // Optimistic removal
    setEntries((prev) => prev.filter((e) => !selectedPaths.has(e.path)));
    setSelectedPaths(new Set());

    try {
      await api.deleteFilesBatch(nodeId, paths);
      showToast(`${paths.length}개 항목을 삭제했습니다.`);
    } catch (e) {
      setEntries(prevEntries);
      showToast(e instanceof Error ? e.message : '삭제 실패', 'error');
    }
  }, [selectedPaths, entries, nodeId, showToast]);

  const handleCopy = useCallback(() => {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    setClipboard({ mode: 'copy', paths, sourceNodeId: nodeId });
    showToast(`${paths.length}개 항목 복사됨 (Ctrl+V로 붙여넣기)`);
  }, [selectedPaths, nodeId, showToast]);

  const handleCut = useCallback(() => {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    setClipboard({ mode: 'cut', paths, sourceNodeId: nodeId });
    showToast(`${paths.length}개 항목 잘라내기됨 (Ctrl+V로 이동)`);
  }, [selectedPaths, nodeId, showToast]);

  const handlePaste = useCallback(async () => {
    if (!clipboard || clipboard.paths.length === 0) return;
    if (clipboard.sourceNodeId !== nodeId) {
      showToast('동일한 서버 내에서만 복사/이동할 수 있습니다.', 'error');
      return;
    }
    try {
      if (clipboard.mode === 'copy') {
        await api.copyFiles(nodeId, clipboard.paths, currentPath, conflictPolicy);
        showToast(`${clipboard.paths.length}개 항목을 복사했습니다.`);
      } else {
        await api.moveFiles(nodeId, clipboard.paths, currentPath, conflictPolicy);
        setClipboard(null);
        showToast(`${clipboard.paths.length}개 항목을 이동했습니다.`);
      }
      void loadDir(currentPath);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '붙여넣기 실패', 'error');
    }
  }, [clipboard, nodeId, currentPath, conflictPolicy, loadDir, showToast]);

  const handleMkdir = async () => {
    const name = prompt('새 폴더 이름을 입력하세요:');
    if (!name || !name.trim()) return;
    const target =
      currentPath === '/' ? `/${name.trim()}` : `${currentPath}/${name.trim()}`;
    try {
      await api.mkdir(nodeId, target);
      void loadDir(currentPath);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '폴더 생성 실패', 'error');
    }
  };

  // Enqueue files from file/folder picker
  const enqueueFileList = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const dropped = Array.from(files).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    uploadQueue.enqueue(nodeId, currentPath, dropped, conflictPolicy);
  };

  // Row selection handler (single / Ctrl toggle / Shift range)
  const handleRowClick = (
    e: React.MouseEvent,
    entry: FileEntry,
    index: number
  ) => {
    if (renamingPath === entry.path) return;
    if (e.shiftKey && lastSelectedIdx !== null) {
      const start = Math.min(lastSelectedIdx, index);
      const end = Math.max(lastSelectedIdx, index);
      const next = new Set(e.ctrlKey || e.metaKey ? selectedPaths : []);
      for (let i = start; i <= end; i++) {
        next.add(visibleEntries[i].path);
      }
      setSelectedPaths(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedPaths);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      setSelectedPaths(next);
      setLastSelectedIdx(index);
    } else {
      setSelectedPaths(new Set([entry.path]));
      setLastSelectedIdx(index);
    }
  };

  // Keyboard shortcuts (F2, Delete, Ctrl+C/X/V/A, Arrows, Enter, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingPath || composePath || renamingPath) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedPaths(new Set(visibleEntries.map((x) => x.path)));
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopy();
        return;
      }
      if (mod && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        handleCut();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        void handlePaste();
        return;
      }
      if (e.key === 'F2' && selectedPaths.size === 1) {
        e.preventDefault();
        const onlyPath = Array.from(selectedPaths)[0];
        const found = visibleEntries.find((x) => x.path === onlyPath);
        if (found) startInlineRename(found);
        return;
      }
      if (e.key === 'Delete' && selectedPaths.size > 0) {
        e.preventDefault();
        void handleDeleteSelected();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedPaths(new Set());
        setContextMenu(null);
        return;
      }
      if (e.key === 'Enter' && selectedPaths.size === 1) {
        const onlyPath = Array.from(selectedPaths)[0];
        const found = visibleEntries.find((x) => x.path === onlyPath);
        if (found) {
          e.preventDefault();
          void handleOpen(found);
        }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (visibleEntries.length === 0) return;
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          lastSelectedIdx === null
            ? 0
            : Math.max(0, Math.min(visibleEntries.length - 1, lastSelectedIdx + delta));
        const nextEntry = visibleEntries[nextIdx];
        setSelectedPaths(new Set([nextEntry.path]));
        setLastSelectedIdx(nextIdx);
        // Ensure focused row stays visible in virtual scroll container
        const sc = scrollContainerRef.current;
        if (sc) {
          const rowTop = nextIdx * ROW_HEIGHT;
          const rowBottom = rowTop + ROW_HEIGHT;
          if (rowTop < sc.scrollTop) sc.scrollTop = rowTop;
          else if (rowBottom > sc.scrollTop + sc.clientHeight) {
            sc.scrollTop = rowBottom - sc.clientHeight;
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    editingPath,
    composePath,
    renamingPath,
    visibleEntries,
    selectedPaths,
    lastSelectedIdx,
    handleCopy,
    handleCut,
    handlePaste,
    handleDeleteSelected,
    handleOpen,
    startInlineRename,
  ]);

  // Drag & Drop handlers
  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    try {
      const dropped = await extractDroppedFiles(e.dataTransfer);
      if (dropped.length === 0) return;
      uploadQueue.enqueue(nodeId, currentPath, dropped, conflictPolicy);
      showToast(`${dropped.length}개 파일이 업로드 큐에 추가되었습니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '드롭 파일 스캔 실패', 'error');
    }
  };

  const segments = currentPath.split('/').filter(Boolean);
  const nodeTransfers = transfers.filter((t) => t.nodeId === nodeId);

  return (
    <div
      className="relative flex flex-col h-full select-none"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 bg-slate-900/60">
        {/* Breadcrumbs */}
        <div className="flex items-center gap-0.5 text-sm overflow-x-auto min-w-0">
          <button
            onClick={() => loadDir('/')}
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 text-slate-300 shrink-0"
          >
            <Home className="w-4 h-4" />
            <span>root</span>
          </button>
          {segments.map((seg, idx) => {
            const segPath = '/' + segments.slice(0, idx + 1).join('/');
            return (
              <React.Fragment key={segPath}>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <button
                  onClick={() => loadDir(segPath)}
                  className="px-2 py-1 rounded hover:bg-slate-800 text-slate-200 truncate max-w-[160px]"
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="필터..."
              className="w-36 sm:w-44 pl-8 pr-6 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-blue-500"
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Conflict Policy */}
          <select
            value={conflictPolicy}
            onChange={(e) => setConflictPolicy(e.target.value as ConflictPolicy)}
            title="파일명 충돌 시 처리 정책"
            className="px-2 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-300 focus:outline-none focus:border-blue-500"
          >
            <option value="rename">충돌 시: 자동 이름변경</option>
            <option value="overwrite">충돌 시: 덮어쓰기</option>
            <option value="skip">충돌 시: 건너뛰기</option>
          </select>

          {/* File & Folder pickers */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              enqueueFileList(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            className="hidden"
            onChange={(e) => {
              enqueueFileList(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-blue-600 hover:bg-blue-500 font-medium"
            title="파일 업로드 (청크 지원)"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>파일</span>
          </button>
          <button
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="폴더 업로드"
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">폴더</span>
          </button>
          <button
            onClick={handleMkdir}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="새 폴더"
          >
            <FolderPlus className="w-4 h-4" />
          </button>

          {clipboard && clipboard.sourceNodeId === nodeId && (
            <button
              onClick={handlePaste}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium"
              title="붙여넣기 (Ctrl+V)"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>붙여넣기 ({clipboard.paths.length})</span>
            </button>
          )}

          {selectedPaths.size > 0 && (
            <button
              onClick={handleDeleteSelected}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-red-900/70 hover:bg-red-800 text-red-200"
              title="선택 삭제 (Del)"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{selectedPaths.size}</span>
            </button>
          )}

          <button
            onClick={() => loadDir(currentPath)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="새로고침"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="mx-4 mt-3 p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-xs flex items-center justify-between">
          <span>{error}</span>
          <button
            onClick={() => loadDir(currentPath)}
            className="px-2 py-1 rounded bg-red-900/60 hover:bg-red-800 text-red-100"
          >
            재시도
          </button>
        </div>
      )}

      {/* Column Header */}
      <div className="grid grid-cols-[1fr_90px_90px] md:grid-cols-[1fr_100px_160px_110px] items-center px-4 py-2 text-[11px] font-semibold uppercase text-slate-400 bg-slate-900/50 border-b border-slate-800">
        <button
          onClick={() => toggleSort('name')}
          className="flex items-center gap-1 text-left hover:text-slate-200"
        >
          <span>이름 ({visibleEntries.length})</span>
          {sortField === 'name' &&
            (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
        </button>
        <button
          onClick={() => toggleSort('size')}
          className="flex items-center gap-1 text-left hover:text-slate-200"
        >
          <span>크기</span>
          {sortField === 'size' &&
            (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
        </button>
        <button
          onClick={() => toggleSort('modTime')}
          className="hidden md:flex items-center gap-1 text-left hover:text-slate-200"
        >
          <span>수정일</span>
          {sortField === 'modTime' &&
            (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
        </button>
        <div className="text-right">작업</div>
      </div>

      {/* Virtualized File List */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, entry: null });
        }}
        className="flex-1 overflow-y-auto relative"
      >
        {/* Parent directory row */}
        {currentPath !== '/' && (
          <div
            onDoubleClick={() => {
              const parent = '/' + segments.slice(0, -1).join('/');
              void loadDir(parent);
            }}
            onClick={() => {
              const parent = '/' + segments.slice(0, -1).join('/');
              void loadDir(parent);
            }}
            style={{ height: ROW_HEIGHT }}
            className="flex items-center gap-2.5 px-4 border-b border-slate-800/60 hover:bg-slate-800/40 cursor-pointer text-sm text-slate-300"
          >
            <Folder className="w-4 h-4 text-amber-400" />
            <span>..</span>
          </div>
        )}

        {visibleEntries.length === 0 && !loading ? (
          <div className="py-16 text-center text-sm text-slate-500">
            {searchQuery
              ? '검색 결과가 없습니다.'
              : '빈 디렉터리입니다. 파일이나 폴더를 여기에 드래그해서 업로드하세요.'}
          </div>
        ) : (
          <div style={{ height: totalHeight, position: 'relative' }}>
            {windowedEntries.map((entry, idx) => {
              const realIdx = startIndex + idx;
              const isSelected = selectedPaths.has(entry.path);
              const isCut =
                clipboard?.mode === 'cut' &&
                clipboard.sourceNodeId === nodeId &&
                clipboard.paths.includes(entry.path);
              const isRenaming = renamingPath === entry.path;

              return (
                <div
                  key={entry.path}
                  style={{
                    position: 'absolute',
                    top: realIdx * ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                  }}
                  onClick={(e) => handleRowClick(e, entry, realIdx)}
                  onDoubleClick={() => handleOpen(entry)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedPaths.has(entry.path)) {
                      setSelectedPaths(new Set([entry.path]));
                      setLastSelectedIdx(realIdx);
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, entry });
                  }}
                  className={`grid grid-cols-[1fr_90px_90px] md:grid-cols-[1fr_100px_160px_110px] items-center px-4 border-b border-slate-800/50 text-sm transition-colors group ${
                    isSelected
                      ? 'bg-blue-600/20 text-white'
                      : 'hover:bg-slate-800/40 text-slate-200'
                  } ${isCut ? 'opacity-45' : ''}`}
                >
                  {/* Name / Inline Rename */}
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    {entry.isDir ? (
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => void commitInlineRename()}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') void commitInlineRename();
                          else if (e.key === 'Escape') setRenamingPath(null);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 min-w-0 px-2 py-0.5 text-sm bg-slate-950 border border-blue-500 rounded text-white focus:outline-none"
                      />
                    ) : (
                      <span className="truncate" title={entry.name}>
                        {entry.name}
                      </span>
                    )}
                  </div>

                  {/* Size */}
                  <div className="font-mono text-xs text-slate-400">
                    {entry.isDir ? '-' : formatBytes(entry.size)}
                  </div>

                  {/* ModTime */}
                  <div className="hidden md:block text-xs text-slate-400 truncate">
                    {new Date(entry.modTime).toLocaleString()}
                  </div>

                  {/* Quick Hover Actions */}
                  <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {!entry.isDir && isComposeFile(entry.name) && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void runComposeAction(entry.path, 'up');
                        }}
                        className="p-1 rounded hover:bg-slate-700 text-purple-400"
                        title="Compose 배포"
                      >
                        <Rocket className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!entry.isDir && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleOpen(entry);
                          }}
                          className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-blue-400"
                          title="편집"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownload(entry);
                          }}
                          className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-emerald-400"
                          title="다운로드"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Drag & Drop Full Overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-30 bg-blue-950/70 backdrop-blur-[2px] border-2 border-dashed border-blue-400 m-2 rounded-xl flex flex-col items-center justify-center gap-2 pointer-events-none">
          <UploadCloud className="w-12 h-12 text-blue-300" />
          <p className="text-base font-semibold text-blue-100">
            파일 또는 폴더를 여기에 놓으세요
          </p>
          <p className="text-xs text-blue-300">
            대상 경로: {currentPath} · 대용량 청크 업로드 지원
          </p>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-medium shadow-xl border ${
            toast.type === 'error'
              ? 'bg-red-950/95 border-red-700 text-red-200'
              : 'bg-slate-900/95 border-slate-700 text-slate-100'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Right-click Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entry={contextMenu.entry}
          selectedCount={selectedPaths.size}
          hasClipboard={Boolean(clipboard && clipboard.sourceNodeId === nodeId)}
          isCompose={Boolean(contextMenu.entry && isComposeFile(contextMenu.entry.name))}
          onClose={() => setContextMenu(null)}
          onOpen={(entry) => void handleOpen(entry)}
          onDownload={handleDownload}
          onCompose={(entry) => void runComposeAction(entry.path, 'up')}
          onRename={startInlineRename}
          onCopy={handleCopy}
          onCut={handleCut}
          onPaste={() => void handlePaste()}
          onDelete={() => void handleDeleteSelected()}
        />
      )}

      {/* Resumable Transfer Queue Drawer */}
      <TransferDrawer
        items={nodeTransfers}
        onPause={(id) => uploadQueue.pause(id)}
        onResume={(id) => uploadQueue.resume(id)}
        onRetry={(id) => uploadQueue.retry(id)}
        onCancel={(id) => uploadQueue.cancel(id)}
        onClearFinished={() => uploadQueue.clearFinished()}
      />

      {/* Text Editor Modal */}
      {editingPath && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-4xl h-[80vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2 text-sm font-mono text-slate-200 truncate">
                <FileCode2 className="w-4 h-4 text-blue-400" />
                <span>{editingPath}</span>
              </div>
              <div className="flex items-center gap-2">
                {isComposeFile(editingPath) && (
                  <button
                    onClick={async () => {
                      const targetPath = editingPath;
                      await handleSaveEditor();
                      void runComposeAction(targetPath, 'up');
                    }}
                    disabled={saving}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-sm font-medium"
                  >
                    <Rocket className="w-4 h-4" />
                    <span>저장 &amp; Compose Up</span>
                  </button>
                )}
                <button
                  onClick={handleSaveEditor}
                  disabled={saving}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-sm font-medium"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? '저장 중...' : '저장'}</span>
                </button>
                <button
                  onClick={() => setEditingPath(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <textarea
              value={editorContent}
              onChange={(e) => setEditorContent(e.target.value)}
              spellCheck={false}
              className="flex-1 w-full bg-slate-950 text-slate-100 font-mono text-xs p-4 focus:outline-none resize-none leading-relaxed select-text"
            />
          </div>
        </div>
      )}

      {/* Compose Runner Modal */}
      {composePath && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-4xl h-[75vh] flex flex-col shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2 text-sm font-mono text-slate-200 truncate">
                <Rocket className="w-4 h-4 text-purple-400 shrink-0" />
                <span className="truncate">{composePath}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  disabled={composeRunning}
                  onClick={() => runComposeAction(composePath, 'up')}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium"
                >
                  Up -d
                </button>
                <button
                  disabled={composeRunning}
                  onClick={() => runComposeAction(composePath, 'pull-up')}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium"
                >
                  Pull &amp; Up
                </button>
                <button
                  disabled={composeRunning}
                  onClick={() => runComposeAction(composePath, 'restart')}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-medium"
                >
                  Restart
                </button>
                <button
                  disabled={composeRunning}
                  onClick={() => runComposeAction(composePath, 'down')}
                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-medium"
                >
                  Down
                </button>
                <button
                  onClick={() => setComposePath(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 ml-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto bg-slate-950 p-4 font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed select-text">
              {composeOutput ||
                (composeRunning ? 'Compose 실행 중...' : '상단 버튼을 눌러 실행하세요.')}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

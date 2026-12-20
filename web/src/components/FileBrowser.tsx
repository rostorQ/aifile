import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  FileCode2,
  Folder,
  FolderPlus,
  FolderSearch,
  FolderUp,
  Home,
  LayoutGrid,
  List,
  MoreVertical,
  Pin,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Square,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  api,
  ComposeAction,
  ConflictPolicy,
  FileEntry,
  formatBytes,
  NodeStatus,
} from '../api';
import {
  extractDroppedFiles,
  TransferItem,
  uploadQueue,
} from '../lib/uploadManager';
import { FileTypeIcon, getPreviewKind, isComposeFile } from '../lib/fileIcons';
import { TransferDrawer } from './TransferDrawer';
import { ContextMenu } from './ContextMenu';
import { PreviewModal } from './PreviewModal';
import { TrashModal } from './TrashModal';
import {
  DeleteConfirmModal,
  MkdirModal,
  ShareLinkModal,
  TransferNodeModal,
} from './ActionModals';

interface Props {
  nodeId: string;
  nodes: NodeStatus[];
  navigatePath?: string | null;
  onNavigated?: () => void;
  onPinPath?: (path: string) => void;
}

type SortField = 'name' | 'size' | 'modTime';
type SortOrder = 'asc' | 'desc';
type ViewMode = 'list' | 'grid';

interface ClipboardState {
  mode: 'copy' | 'cut';
  paths: string[];
  sourceNodeId: string;
}

interface ToastState {
  type: 'info' | 'error';
  text: string;
  undoTrashIds?: string[];
}

const ROW_HEIGHT = 52;
const OVERSCAN = 8;

export const FileBrowser: React.FC<Props> = ({
  nodeId,
  nodes,
  navigatePath,
  onNavigated,
  onPinPath,
}) => {
  const [currentPath, setCurrentPath] = useState('/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  // View, Search & Sort
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [selectMode, setSelectMode] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [recursiveSearch, setRecursiveSearch] = useState(false);
  const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>('rename');
  const [showNewMenu, setShowNewMenu] = useState(false);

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

  // Drag & Drop (External Upload + Internal Move)
  const [isExternalDragging, setIsExternalDragging] = useState(false);
  const [internalDragPaths, setInternalDragPaths] = useState<string[] | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const dragCounterRef = useRef(0);

  // Transfer Queue state
  const [transfers, setTransfers] = useState<TransferItem[]>([]);

  // Mobile FAB, Pull-to-refresh, Long-press state
  const [fabOpen, setFabOpen] = useState(false);
  const [pullDist, setPullDist] = useState(0);
  const pullStartYRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [previewEntry, setPreviewEntry] = useState<FileEntry | null>(null);
  const [showMkdirModal, setShowMkdirModal] = useState(false);
  const [deleteTargetPaths, setDeleteTargetPaths] = useState<string[] | null>(null);
  const [showTrashModal, setShowTrashModal] = useState(false);
  const [sharePath, setSharePath] = useState<string | null>(null);
  const [transferSourcePath, setTransferSourcePath] = useState<string | null>(null);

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

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;

  const showToast = useCallback(
    (text: string, type: 'info' | 'error' = 'info', undoTrashIds?: string[]) => {
      setToast({ text, type, undoTrashIds });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const ms = toast.undoTrashIds?.length ? 5500 : 3200;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  // Close "+ New" dropdown on outside click
  useEffect(() => {
    if (!showNewMenu) return;
    const onDown = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showNewMenu]);

  // Debounce search input (180ms)
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 180);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Warn before closing tab if uploads are active
  useEffect(() => {
    const hasActive = transfers.some(
      (t) => t.status === 'uploading' || t.status === 'queued'
    );
    if (!hasActive) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [transfers]);

  // Load directory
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

  // Reset on node change
  useEffect(() => {
    setCurrentPath('/');
    setSearchInput('');
    setSearchQuery('');
    setSearchResults(null);
    setClipboard(null);
    setSelectMode(false);
    void loadDir('/');
    return () => {
      listAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
  }, [nodeId, loadDir]);

  // Navigate when sidebar pinned path clicked
  useEffect(() => {
    if (navigatePath) {
      setSearchInput('');
      setSearchQuery('');
      setSearchResults(null);
      void loadDir(navigatePath);
      onNavigated?.();
    }
  }, [navigatePath, loadDir, onNavigated]);

  // Recursive backend search when enabled
  useEffect(() => {
    if (!recursiveSearch || !searchQuery) {
      setSearchResults(null);
      setSearchTruncated(false);
      return;
    }
    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;

    let ext = '';
    let q = searchQuery;
    if (q.startsWith('.') && !q.includes(' ') && q.length <= 10) {
      ext = q;
      q = '';
    }

    setLoading(true);
    api
      .searchFiles(nodeId, currentPath, q, ext, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setSearchResults(res.entries);
        setSearchTruncated(res.truncated);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          showToast(e instanceof Error ? e.message : '검색 실패', 'error');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [nodeId, currentPath, recursiveSearch, searchQuery, showToast]);

  // Subscribe to global upload queue
  useEffect(() => {
    const unsub = uploadQueue.subscribe(setTransfers);
    uploadQueue.setCompletionHandler((completedNodeId, targetDir) => {
      if (completedNodeId === nodeId && targetDir === currentPathRef.current) {
        void loadDir(currentPathRef.current);
      }
    });
    return () => unsub();
  }, [nodeId, loadDir]);

  // Observe viewport height for virtual scroll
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
    const base =
      recursiveSearch && searchQuery && searchResults !== null
        ? searchResults
        : searchQuery
        ? entries.filter((e) =>
            e.name.toLowerCase().includes(searchQuery.toLowerCase())
          )
        : entries;

    return [...base].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, {
          sensitivity: 'base',
          numeric: true,
        });
      } else if (sortField === 'size') {
        cmp = a.size - b.size;
      } else {
        cmp = new Date(a.modTime).getTime() - new Date(b.modTime).getTime();
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [entries, searchResults, recursiveSearch, searchQuery, sortField, sortOrder]);

  // Virtual scrolling window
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

  // Inline rename
  const startInlineRename = useCallback((entry: FileEntry) => {
    setRenamingPath(entry.path);
    setRenameValue(entry.name);
    setSelectedPaths(new Set([entry.path]));
    requestAnimationFrame(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      const dotIdx = !entry.isDir ? entry.name.lastIndexOf('.') : -1;
      if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
      else input.select();
    });
  }, []);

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

  const handleDownloadZip = useCallback(
    async (pathsArg?: string[], zipName?: string) => {
      const paths = pathsArg || Array.from(selectedPaths);
      if (paths.length === 0) return;
      showToast('ZIP 압축 다운로드를 준비 중입니다...');
      try {
        await api.downloadZip(nodeId, paths, zipName);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'ZIP 다운로드 실패', 'error');
      }
    },
    [nodeId, selectedPaths, showToast]
  );

  const handleDownload = useCallback(
    (entry: FileEntry) => {
      if (entry.isDir) {
        void handleDownloadZip([entry.path], `${entry.name}.zip`);
        return;
      }
      const a = document.createElement('a');
      a.href = api.downloadUrl(nodeId, entry.path);
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    },
    [nodeId, handleDownloadZip]
  );

  const handleOpen = useCallback(
    async (entry: FileEntry, forceEdit = false) => {
      if (entry.isDir) {
        setSearchInput('');
        setSearchQuery('');
        setSearchResults(null);
        void loadDir(entry.path);
        return;
      }
      const kind = getPreviewKind(entry.name, false);
      if (!forceEdit && (kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'audio')) {
        setPreviewEntry(entry);
        return;
      }
      if (!forceEdit && kind === 'none') {
        handleDownload(entry);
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
    [nodeId, loadDir, handleDownload, showToast]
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

  const openDeleteConfirm = useCallback(() => {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    setDeleteTargetPaths(paths);
  }, [selectedPaths]);

  const executeMoveToTrash = async (paths: string[]) => {
    const prevEntries = entries;
    const pathSet = new Set(paths);
    setEntries((prev) => prev.filter((e) => !pathSet.has(e.path)));
    setSelectedPaths(new Set());

    try {
      const res = await api.moveToTrash(nodeId, paths);
      const ids = (res.trashed || []).map((t) => t.id);
      showToast(`${paths.length}개 항목을 휴지통으로 이동했습니다.`, 'info', ids);
    } catch (e) {
      setEntries(prevEntries);
      showToast(e instanceof Error ? e.message : '휴지통 이동 실패', 'error');
    }
  };

  const executePermanentDelete = async (paths: string[]) => {
    const prevEntries = entries;
    const pathSet = new Set(paths);
    setEntries((prev) => prev.filter((e) => !pathSet.has(e.path)));
    setSelectedPaths(new Set());

    try {
      await api.deleteFilesBatch(nodeId, paths);
      showToast(`${paths.length}개 항목을 영구 삭제했습니다.`);
    } catch (e) {
      setEntries(prevEntries);
      showToast(e instanceof Error ? e.message : '삭제 실패', 'error');
    }
  };

  const handleUndoTrash = async (ids: string[]) => {
    setToast(null);
    try {
      await api.restoreTrash(nodeId, ids);
      showToast('삭제를 취소하고 복원했습니다.');
      void loadDir(currentPath);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '복원 실패', 'error');
    }
  };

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

  const handleInternalMove = async (sources: string[], destDir: string) => {
    const filtered = sources.filter((s) => s !== destDir);
    if (filtered.length === 0) return;
    try {
      await api.moveFiles(nodeId, filtered, destDir, conflictPolicy);
      showToast(`${filtered.length}개 항목을 ${destDir}(으)로 이동했습니다.`);
      void loadDir(currentPath);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '이동 실패', 'error');
    }
  };

  const enqueueFileList = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const dropped = Array.from(files).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    uploadQueue.enqueue(nodeId, currentPath, dropped, conflictPolicy);
  };

  const isTouchOrMobile = () =>
    window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;

  const togglePathSelection = (path: string, index: number) => {
    const next = new Set(selectedPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setSelectedPaths(next);
    setLastSelectedIdx(index);
  };

  const handleRowClick = (e: React.MouseEvent, entry: FileEntry, index: number) => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (renamingPath === entry.path) return;
    if (selectMode) {
      togglePathSelection(entry.path, index);
      return;
    }
    if (isTouchOrMobile() && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      setSelectedPaths(new Set([entry.path]));
      setLastSelectedIdx(index);
      void handleOpen(entry);
      return;
    }
    if (e.shiftKey && lastSelectedIdx !== null) {
      const start = Math.min(lastSelectedIdx, index);
      const end = Math.max(lastSelectedIdx, index);
      const next = new Set(e.ctrlKey || e.metaKey ? selectedPaths : []);
      for (let i = start; i <= end; i++) {
        next.add(visibleEntries[i].path);
      }
      setSelectedPaths(next);
    } else if (e.ctrlKey || e.metaKey) {
      togglePathSelection(entry.path, index);
    } else {
      setSelectedPaths(new Set([entry.path]));
      setLastSelectedIdx(index);
    }
  };

  // Keyboard shortcuts
  const anyModalOpen = Boolean(
    editingPath ||
      composePath ||
      renamingPath ||
      previewEntry ||
      showMkdirModal ||
      deleteTargetPaths ||
      showTrashModal ||
      sharePath ||
      transferSourcePath
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (anyModalOpen) return;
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
        openDeleteConfirm();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedPaths(new Set());
        setSelectMode(false);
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
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && viewMode === 'list') {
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
    anyModalOpen,
    visibleEntries,
    selectedPaths,
    lastSelectedIdx,
    viewMode,
    handleCopy,
    handleCut,
    handlePaste,
    openDeleteConfirm,
    handleOpen,
    startInlineRename,
  ]);

  // External file drag & drop handlers
  const onContainerDragEnter = (e: React.DragEvent) => {
    if (internalDragPaths) return;
    e.preventDefault();
    dragCounterRef.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsExternalDragging(true);
    }
  };
  const onContainerDragLeave = (e: React.DragEvent) => {
    if (internalDragPaths) return;
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsExternalDragging(false);
    }
  };
  const onContainerDragOver = (e: React.DragEvent) => {
    if (internalDragPaths) return;
    e.preventDefault();
  };
  const onContainerDrop = async (e: React.DragEvent) => {
    if (internalDragPaths) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsExternalDragging(false);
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
  const hasOtherNodes = nodes.filter((n) => n.id !== nodeId && n.online).length > 0;

  return (
    <div
      className="relative flex flex-col h-full select-none"
      onDragEnter={onContainerDragEnter}
      onDragLeave={onContainerDragLeave}
      onDragOver={onContainerDragOver}
      onDrop={onContainerDrop}
    >
      {/* Hidden File, Folder & Mobile Camera inputs */}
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
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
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

      {/* Top Toolbar (Clean 2-group layout) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 md:px-4 py-2 border-b border-slate-800 bg-slate-900/60">
        {/* Breadcrumbs (also drop targets for internal drag-move!) */}
        <div className="flex items-center gap-0.5 text-xs md:text-sm overflow-x-auto min-w-0">
          <button
            onClick={() => void loadDir('/')}
            onDragOver={(e) => {
              if (!internalDragPaths) return;
              e.preventDefault();
              setDropTargetPath('/');
            }}
            onDragLeave={() => setDropTargetPath(null)}
            onDrop={(e) => {
              if (!internalDragPaths) return;
              e.preventDefault();
              e.stopPropagation();
              const src = internalDragPaths;
              setInternalDragPaths(null);
              setDropTargetPath(null);
              void handleInternalMove(src, '/');
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded shrink-0 transition-colors ${
              dropTargetPath === '/'
                ? 'bg-blue-600 text-white'
                : 'hover:bg-slate-800 text-slate-300'
            }`}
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
                  onClick={() => void loadDir(segPath)}
                  onDragOver={(e) => {
                    if (!internalDragPaths) return;
                    e.preventDefault();
                    setDropTargetPath(segPath);
                  }}
                  onDragLeave={() => setDropTargetPath(null)}
                  onDrop={(e) => {
                    if (!internalDragPaths) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const src = internalDragPaths;
                    setInternalDragPaths(null);
                    setDropTargetPath(null);
                    void handleInternalMove(src, segPath);
                  }}
                  className={`px-2 py-1 rounded truncate max-w-[140px] transition-colors ${
                    dropTargetPath === segPath
                      ? 'bg-blue-600 text-white'
                      : 'hover:bg-slate-800 text-slate-200'
                  }`}
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
          {onPinPath && currentPath !== '/' && (
            <button
              onClick={() => {
                onPinPath(currentPath);
                showToast(`'${currentPath}' 경로를 사이드바에 고정했습니다.`);
              }}
              className="p-1 ml-1 rounded hover:bg-slate-800 text-slate-500 hover:text-amber-400 shrink-0"
              title="현재 폴더 사이드바 즐겨찾기 고정"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {/* Search + Recursive toggle */}
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={recursiveSearch ? '하위 폴더 검색 (.ext 가능)' : '필터...'}
              className="w-32 sm:w-44 pl-8 pr-12 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-blue-500"
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput('')}
                className="absolute right-7 text-slate-500 hover:text-slate-300"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={() => setRecursiveSearch((r) => !r)}
              className={`absolute right-1.5 p-1 rounded ${
                recursiveSearch
                  ? 'bg-blue-600/30 text-blue-300'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
              title="하위 폴더 재귀 검색 켜기/끄기"
            >
              <FolderSearch className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Unified "+ New / Upload" Dropdown */}
          <div ref={newMenuRef} className="relative">
            <button
              onClick={() => setShowNewMenu((s) => !s)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">새로 만들기</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {showNewMenu && (
              <div className="absolute right-0 mt-1.5 z-40 w-52 py-1.5 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl text-xs">
                <button
                  onClick={() => {
                    setShowNewMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-200 hover:bg-slate-800"
                >
                  <Upload className="w-4 h-4 text-blue-400" />
                  <span>파일 업로드 (청크 지원)</span>
                </button>
                <button
                  onClick={() => {
                    setShowNewMenu(false);
                    folderInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-200 hover:bg-slate-800"
                >
                  <FolderUp className="w-4 h-4 text-emerald-400" />
                  <span>폴더 업로드</span>
                </button>
                <button
                  onClick={() => {
                    setShowNewMenu(false);
                    setShowMkdirModal(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-200 hover:bg-slate-800"
                >
                  <FolderPlus className="w-4 h-4 text-amber-400" />
                  <span>새 폴더 만들기</span>
                </button>
                <div className="my-1 border-t border-slate-800" />
                <div className="px-3 py-1.5">
                  <div className="text-[10px] text-slate-500 mb-1">중복 파일명 정책</div>
                  <select
                    value={conflictPolicy}
                    onChange={(e) => setConflictPolicy(e.target.value as ConflictPolicy)}
                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200"
                  >
                    <option value="rename">자동 이름변경 (1)</option>
                    <option value="overwrite">덮어쓰기</option>
                    <option value="skip">건너뛰기</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Mobile / Checkbox Select Mode Toggle */}
          <button
            onClick={() => {
              setSelectMode((m) => {
                if (m) setSelectedPaths(new Set());
                return !m;
              });
            }}
            className={`p-1.5 rounded-lg transition-colors ${
              selectMode
                ? 'bg-blue-600/30 text-blue-300 border border-blue-500/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
            title="다중 선택 모드 (체크박스)"
          >
            <CheckSquare className="w-4 h-4" />
          </button>

          {/* List / Grid View Toggle */}
          <button
            onClick={() => setViewMode((v) => (v === 'list' ? 'grid' : 'list'))}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title={viewMode === 'list' ? '그리드(썸네일) 보기' : '리스트 보기'}
          >
            {viewMode === 'list' ? (
              <LayoutGrid className="w-4 h-4" />
            ) : (
              <List className="w-4 h-4" />
            )}
          </button>

          {/* Trash */}
          <button
            onClick={() => setShowTrashModal(true)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-red-300"
            title="휴지통"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {/* Refresh */}
          <button
            onClick={() => void loadDir(currentPath)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="새로고침"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Contextual Selection / Clipboard Action Bar */}
      {(selectedPaths.size > 0 || (clipboard && clipboard.sourceNodeId === nodeId)) && (
        <div className="px-4 py-1.5 bg-blue-950/50 border-b border-blue-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-blue-200 font-medium">
            {selectedPaths.size > 0 ? (
              <>
                <span>{selectedPaths.size}개 선택됨</span>
                <button
                  onClick={() => setSelectedPaths(new Set())}
                  className="text-[11px] text-blue-400 hover:text-blue-200 underline"
                >
                  해제
                </button>
              </>
            ) : (
              <span className="text-emerald-300">
                클립보드: {clipboard?.paths.length}개 ({clipboard?.mode === 'copy' ? '복사' : '이동'} 대기)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {selectedPaths.size > 0 && (
              <>
                <button
                  onClick={() => void handleDownloadZip()}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>ZIP</span>
                </button>
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">복사</span>
                </button>
                <button
                  onClick={handleCut}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">이동</span>
                </button>
                <button
                  onClick={openDeleteConfirm}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-red-900/80 hover:bg-red-800 text-red-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>삭제</span>
                </button>
              </>
            )}
            {clipboard && clipboard.sourceNodeId === nodeId && (
              <button
                onClick={() => void handlePaste()}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>여기에 붙여넣기</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Recursive search indicator */}
      {recursiveSearch && searchQuery && (
        <div className="px-4 py-1.5 bg-slate-900/80 border-b border-slate-800 text-[11px] text-slate-400 flex items-center justify-between">
          <span>
            하위 폴더 검색 결과: <b className="text-slate-200">{visibleEntries.length}건</b>
            {searchTruncated && ' (상위 500건만 표시됨)'}
          </span>
          <button
            onClick={() => {
              setSearchInput('');
              setRecursiveSearch(false);
            }}
            className="text-blue-400 hover:underline"
          >
            검색 종료
          </button>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="mx-4 mt-3 p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-xs flex items-center justify-between">
          <span>{error}</span>
          <button
            onClick={() => void loadDir(currentPath)}
            className="px-2 py-1 rounded bg-red-900/60 hover:bg-red-800 text-red-100"
          >
            재시도
          </button>
        </div>
      )}

      {/* Column Header (List view only) */}
      {viewMode === 'list' && (
        <div className="grid grid-cols-[1fr_48px] md:grid-cols-[1fr_100px_160px_124px] items-center px-4 py-2 text-[11px] font-semibold uppercase text-slate-400 bg-slate-900/50 border-b border-slate-800">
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
            className="hidden md:flex items-center gap-1 text-left hover:text-slate-200"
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
      )}

      {/* Main Scroll Area (with Pull-to-refresh on mobile) */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onTouchStart={(e) => {
          if (scrollContainerRef.current && scrollContainerRef.current.scrollTop <= 0 && e.touches.length === 1) {
            pullStartYRef.current = e.touches[0].clientY;
          } else {
            pullStartYRef.current = null;
          }
        }}
        onTouchMove={(e) => {
          if (pullStartYRef.current === null || e.touches.length !== 1) return;
          const dy = e.touches[0].clientY - pullStartYRef.current;
          if (dy > 10 && scrollContainerRef.current && scrollContainerRef.current.scrollTop <= 0) {
            setPullDist(Math.min(90, dy * 0.55));
          } else {
            setPullDist(0);
          }
        }}
        onTouchEnd={() => {
          if (pullDist >= 56) {
            void loadDir(currentPath);
          }
          pullStartYRef.current = null;
          setPullDist(0);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, entry: null });
        }}
        className="flex-1 overflow-y-auto relative"
      >
        {/* Pull-to-refresh indicator */}
        {pullDist > 0 && (
          <div
            style={{ height: pullDist }}
            className="flex items-center justify-center gap-2 text-xs text-blue-300 bg-slate-900/70 border-b border-slate-800 transition-all"
          >
            <RefreshCw className={`w-4 h-4 ${pullDist >= 56 ? 'animate-spin' : ''}`} />
            <span>{pullDist >= 56 ? '놓으면 새로고침' : '당겨서 새로고침'}</span>
          </div>
        )}
        {/* Parent directory row */}
        {currentPath !== '/' && !(recursiveSearch && searchQuery) && (
          <div
            onClick={() => {
              const parent = '/' + segments.slice(0, -1).join('/');
              void loadDir(parent);
            }}
            onDragOver={(e) => {
              if (!internalDragPaths) return;
              e.preventDefault();
              setDropTargetPath('..');
            }}
            onDragLeave={() => setDropTargetPath(null)}
            onDrop={(e) => {
              if (!internalDragPaths) return;
              e.preventDefault();
              e.stopPropagation();
              const parent = '/' + segments.slice(0, -1).join('/');
              const src = internalDragPaths;
              setInternalDragPaths(null);
              setDropTargetPath(null);
              void handleInternalMove(src, parent);
            }}
            style={{ height: ROW_HEIGHT }}
            className={`flex items-center gap-2.5 px-4 border-b border-slate-800/60 cursor-pointer text-sm text-slate-300 ${
              dropTargetPath === '..' ? 'bg-blue-600/30' : 'hover:bg-slate-800/40'
            }`}
          >
            <Folder className="w-4 h-4 text-amber-400" />
            <span>..</span>
          </div>
        )}

        {/* Skeleton Loading */}
        {loading && entries.length === 0 ? (
          <div className="p-4 space-y-2.5">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="h-9 rounded-lg bg-slate-900/90 border border-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            {searchQuery
              ? '검색 결과가 없습니다.'
              : '빈 디렉터리입니다. 파일이나 폴더를 여기에 드래그해서 업로드하세요.'}
          </div>
        ) : viewMode === 'list' ? (
          /* Virtualized List View */
          <div style={{ height: totalHeight, position: 'relative' }}>
            {windowedEntries.map((entry, idx) => {
              const realIdx = startIndex + idx;
              const isSelected = selectedPaths.has(entry.path);
              const isCut =
                clipboard?.mode === 'cut' &&
                clipboard.sourceNodeId === nodeId &&
                clipboard.paths.includes(entry.path);
              const isRenaming = renamingPath === entry.path;
              const isDropTarget = dropTargetPath === entry.path && entry.isDir;

              return (
                <div
                  key={entry.path}
                  draggable={!isRenaming}
                  onDragStart={(e) => {
                    const dragList = selectedPaths.has(entry.path)
                      ? Array.from(selectedPaths)
                      : [entry.path];
                    setInternalDragPaths(dragList);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', entry.path);
                  }}
                  onDragEnd={() => {
                    setInternalDragPaths(null);
                    setDropTargetPath(null);
                  }}
                  onDragOver={(e) => {
                    if (!internalDragPaths || !entry.isDir) return;
                    if (internalDragPaths.includes(entry.path)) return;
                    e.preventDefault();
                    setDropTargetPath(entry.path);
                  }}
                  onDragLeave={() => {
                    if (dropTargetPath === entry.path) setDropTargetPath(null);
                  }}
                  onDrop={(e) => {
                    if (!internalDragPaths || !entry.isDir) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const src = internalDragPaths;
                    setInternalDragPaths(null);
                    setDropTargetPath(null);
                    void handleInternalMove(src, entry.path);
                  }}
                  style={{
                    position: 'absolute',
                    top: realIdx * ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                  }}
                  onClick={(e) => handleRowClick(e, entry, realIdx)}
                  onDoubleClick={() => void handleOpen(entry)}
                  onTouchStart={() => {
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                    longPressTriggeredRef.current = false;
                    longPressTimerRef.current = setTimeout(() => {
                      longPressTriggeredRef.current = true;
                      if (navigator.vibrate) navigator.vibrate(15);
                      setSelectMode(true);
                      setSelectedPaths((prev) => {
                        const next = new Set(prev);
                        next.add(entry.path);
                        return next;
                      });
                      setLastSelectedIdx(realIdx);
                    }, 450);
                  }}
                  onTouchMove={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onTouchEnd={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedPaths.has(entry.path)) {
                      setSelectedPaths(new Set([entry.path]));
                      setLastSelectedIdx(realIdx);
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, entry });
                  }}
                  className={`grid grid-cols-[1fr_48px] md:grid-cols-[1fr_100px_160px_124px] items-center px-3 md:px-4 border-b border-slate-800/50 text-sm transition-colors group ${
                    isDropTarget
                      ? 'bg-blue-600/35 ring-1 ring-inset ring-blue-400 text-white'
                      : isSelected
                      ? 'bg-blue-600/20 text-white'
                      : 'hover:bg-slate-800/40 text-slate-200'
                  } ${isCut ? 'opacity-45' : ''}`}
                >
                  {/* Name / Mobile 2-line metadata / Inline Rename */}
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    {selectMode && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePathSelection(entry.path, realIdx);
                        }}
                        className="text-blue-400 shrink-0 p-1"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500" />
                        )}
                      </button>
                    )}
                    <FileTypeIcon name={entry.name} isDir={entry.isDir} />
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
                      <div className="min-w-0">
                        <div className="truncate" title={entry.name}>
                          {entry.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate md:hidden">
                          {entry.isDir ? '폴더' : formatBytes(entry.size)} ·{' '}
                          {new Date(entry.modTime).toLocaleDateString()}
                        </div>
                        {recursiveSearch && searchQuery && (
                          <div className="hidden md:block text-[10px] text-slate-500 truncate">
                            {entry.path}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Size (Desktop) */}
                  <div className="hidden md:block font-mono text-xs text-slate-400">
                    {entry.isDir ? '-' : formatBytes(entry.size)}
                  </div>

                  {/* ModTime (Desktop) */}
                  <div className="hidden md:block text-xs text-slate-400 truncate">
                    {new Date(entry.modTime).toLocaleString()}
                  </div>

                  {/* Quick Actions (44x44 touch target on mobile) */}
                  <div className="flex items-center justify-end gap-0.5">
                    <div className="hidden md:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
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
                      {!entry.isDir &&
                        ['image', 'pdf', 'video', 'audio'].includes(
                          getPreviewKind(entry.name, false)
                        ) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewEntry(entry);
                            }}
                            className="p-1 rounded hover:bg-slate-700 text-emerald-400"
                            title="미리보기"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownload(entry);
                        }}
                        className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-emerald-400"
                        title={entry.isDir ? '폴더 다운로드 (ZIP)' : '다운로드'}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        setSelectedPaths(new Set([entry.path]));
                        setLastSelectedIdx(realIdx);
                        setContextMenu({ x: rect.left, y: rect.bottom + 4, entry });
                      }}
                      className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:p-1.5 flex items-center justify-center rounded hover:bg-slate-700 text-slate-400 hover:text-slate-100"
                      title="더보기"
                      aria-label="더보기"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Grid / Lightweight Thumbnail View (with desktop drag-move) */
          <div className="p-3 md:p-4 pb-24 md:pb-6 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {visibleEntries.map((entry, idx) => {
              const isSelected = selectedPaths.has(entry.path);
              const isImg = getPreviewKind(entry.name, entry.isDir) === 'image';
              const isDropTarget = dropTargetPath === entry.path && entry.isDir;

              return (
                <div
                  key={entry.path}
                  draggable
                  onDragStart={(e) => {
                    const dragList = selectedPaths.has(entry.path)
                      ? Array.from(selectedPaths)
                      : [entry.path];
                    setInternalDragPaths(dragList);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', entry.path);
                  }}
                  onDragEnd={() => {
                    setInternalDragPaths(null);
                    setDropTargetPath(null);
                  }}
                  onDragOver={(e) => {
                    if (!internalDragPaths || !entry.isDir) return;
                    if (internalDragPaths.includes(entry.path)) return;
                    e.preventDefault();
                    setDropTargetPath(entry.path);
                  }}
                  onDragLeave={() => {
                    if (dropTargetPath === entry.path) setDropTargetPath(null);
                  }}
                  onDrop={(e) => {
                    if (!internalDragPaths || !entry.isDir) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const src = internalDragPaths;
                    setInternalDragPaths(null);
                    setDropTargetPath(null);
                    void handleInternalMove(src, entry.path);
                  }}
                  onClick={(e) => handleRowClick(e, entry, idx)}
                  onDoubleClick={() => void handleOpen(entry)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedPaths.has(entry.path)) {
                      setSelectedPaths(new Set([entry.path]));
                      setLastSelectedIdx(idx);
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, entry });
                  }}
                  className={`relative group rounded-xl border p-2.5 flex flex-col gap-2 cursor-pointer transition-colors ${
                    isDropTarget
                      ? 'bg-blue-600/30 border-blue-400'
                      : isSelected
                      ? 'bg-blue-600/20 border-blue-500/60'
                      : 'bg-slate-900/60 border-slate-800 hover:border-slate-700 hover:bg-slate-800/50'
                  }`}
                >
                  <div className="h-24 rounded-lg bg-slate-950/80 flex items-center justify-center overflow-hidden">
                    {isImg ? (
                      <img
                        src={api.thumbUrl(nodeId, entry.path, 320)}
                        alt={entry.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <FileTypeIcon
                        name={entry.name}
                        isDir={entry.isDir}
                        className="w-10 h-10"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200 truncate" title={entry.name}>
                      {entry.name}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      {entry.isDir ? '폴더' : formatBytes(entry.size)}
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setSelectedPaths(new Set([entry.path]));
                      setLastSelectedIdx(idx);
                      setContextMenu({ x: rect.left, y: rect.bottom + 4, entry });
                    }}
                    className="absolute top-2 right-2 p-1 rounded-md bg-slate-900/80 text-slate-300 hover:text-white"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* External Drag & Drop Full Overlay */}
      {isExternalDragging && (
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

      {/* Toast Notification with optional 5s Undo */}
      {toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-medium shadow-xl border flex items-center gap-3 ${
            toast.type === 'error'
              ? 'bg-red-950/95 border-red-700 text-red-200'
              : 'bg-slate-900/95 border-slate-700 text-slate-100'
          }`}
        >
          <span>{toast.text}</span>
          {toast.undoTrashIds && toast.undoTrashIds.length > 0 && (
            <button
              onClick={() => void handleUndoTrash(toast.undoTrashIds!)}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white"
            >
              <RotateCcw className="w-3 h-3" />
              <span>실행 취소</span>
            </button>
          )}
        </div>
      )}

      {/* Right-click / More Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entry={contextMenu.entry}
          selectedCount={selectedPaths.size}
          hasClipboard={Boolean(clipboard && clipboard.sourceNodeId === nodeId)}
          isCompose={Boolean(contextMenu.entry && isComposeFile(contextMenu.entry.name))}
          canPreview={Boolean(
            contextMenu.entry &&
              ['image', 'pdf', 'video', 'audio'].includes(
                getPreviewKind(contextMenu.entry.name, contextMenu.entry.isDir)
              )
          )}
          hasOtherNodes={hasOtherNodes}
          onClose={() => setContextMenu(null)}
          onPreview={(entry) => setPreviewEntry(entry)}
          onOpen={(entry) => void handleOpen(entry, true)}
          onDownload={handleDownload}
          onDownloadZip={() => void handleDownloadZip()}
          onShare={(entry) => setSharePath(entry.path)}
          onTransferNode={(entry) => setTransferSourcePath(entry.path)}
          onCompose={(entry) => void runComposeAction(entry.path, 'up')}
          onRename={startInlineRename}
          onCopy={handleCopy}
          onCut={handleCut}
          onPaste={() => void handlePaste()}
          onDelete={openDeleteConfirm}
        />
      )}

      {/* Mobile Thumb-Zone FAB (Floating Action Button) */}
      <div
        className={`md:hidden fixed right-4 z-30 flex flex-col items-end gap-2.5 pb-[env(safe-area-inset-bottom)] ${
          nodeTransfers.length > 0 ? 'bottom-20' : 'bottom-5'
        }`}
      >
        {fabOpen && (
          <div className="flex flex-col items-end gap-2">
            <button
              onClick={() => {
                setFabOpen(false);
                cameraInputRef.current?.click();
              }}
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-slate-900 border border-slate-700 shadow-xl text-xs font-medium text-slate-100 active:bg-slate-800"
            >
              <Camera className="w-4 h-4 text-emerald-400" />
              <span>카메라 촬영 업로드</span>
            </button>
            <button
              onClick={() => {
                setFabOpen(false);
                fileInputRef.current?.click();
              }}
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-slate-900 border border-slate-700 shadow-xl text-xs font-medium text-slate-100 active:bg-slate-800"
            >
              <Upload className="w-4 h-4 text-blue-400" />
              <span>사진 · 파일 업로드</span>
            </button>
            <button
              onClick={() => {
                setFabOpen(false);
                setShowMkdirModal(true);
              }}
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-slate-900 border border-slate-700 shadow-xl text-xs font-medium text-slate-100 active:bg-slate-800"
            >
              <FolderPlus className="w-4 h-4 text-amber-400" />
              <span>새 폴더 만들기</span>
            </button>
          </div>
        )}
        <button
          onClick={() => setFabOpen((o) => !o)}
          aria-label="빠른 업로드 및 생성"
          className="w-14 h-14 rounded-full bg-blue-600 hover:bg-blue-500 active:scale-95 text-white shadow-2xl flex items-center justify-center transition-transform"
        >
          <Plus className={`w-6 h-6 transition-transform ${fabOpen ? 'rotate-45' : ''}`} />
        </button>
      </div>

      {/* Transfer Queue Drawer */}
      <TransferDrawer
        items={nodeTransfers}
        onPause={(id) => uploadQueue.pause(id)}
        onResume={(id) => uploadQueue.resume(id)}
        onRetry={(id) => uploadQueue.retry(id)}
        onCancel={(id) => uploadQueue.cancel(id)}
        onClearFinished={() => uploadQueue.clearFinished()}
      />

      {/* Lightbox Preview Modal */}
      {previewEntry && (
        <PreviewModal
          nodeId={nodeId}
          entries={visibleEntries}
          current={previewEntry}
          onSelect={setPreviewEntry}
          onDownload={handleDownload}
          onShare={(e) => {
            setPreviewEntry(null);
            setSharePath(e.path);
          }}
          onClose={() => setPreviewEntry(null)}
        />
      )}

      {/* Custom Modals */}
      {showMkdirModal && (
        <MkdirModal
          currentPath={currentPath}
          onConfirm={async (name) => {
            const target = currentPath === '/' ? `/${name}` : `${currentPath}/${name}`;
            await api.mkdir(nodeId, target);
            void loadDir(currentPath);
          }}
          onClose={() => setShowMkdirModal(false)}
        />
      )}

      {deleteTargetPaths && (
        <DeleteConfirmModal
          paths={deleteTargetPaths}
          onTrash={() => executeMoveToTrash(deleteTargetPaths)}
          onPermanent={() => executePermanentDelete(deleteTargetPaths)}
          onClose={() => setDeleteTargetPaths(null)}
        />
      )}

      {showTrashModal && (
        <TrashModal
          nodeId={nodeId}
          onRestored={() => void loadDir(currentPath)}
          onClose={() => setShowTrashModal(false)}
        />
      )}

      {sharePath && (
        <ShareLinkModal
          nodeId={nodeId}
          path={sharePath}
          onClose={() => setSharePath(null)}
        />
      )}

      {transferSourcePath && (
        <TransferNodeModal
          sourceNodeId={nodeId}
          sourcePath={transferSourcePath}
          nodes={nodes}
          conflictPolicy={conflictPolicy}
          onSuccess={(targetName) =>
            showToast(`'${targetName}' 서버로 파일을 직접 전송했습니다.`)
          }
          onClose={() => setTransferSourcePath(null)}
        />
      )}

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

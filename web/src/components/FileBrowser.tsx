import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Pencil,
  RefreshCw,
  Rocket,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ComposeAction, FileEntry, formatBytes } from '../api';

function isComposeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    (lower.includes('compose') || lower === 'docker-compose.yml' || lower === 'docker-compose.yaml') &&
    (lower.endsWith('.yml') || lower.endsWith('.yaml'))
  );
}

interface Props {
  nodeId: string;
}

export const FileBrowser: React.FC<Props> = ({ nodeId }) => {
  const [currentPath, setCurrentPath] = useState('/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Text editor modal state
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [saving, setSaving] = useState(false);

  // Compose runner modal state
  const [composePath, setComposePath] = useState<string | null>(null);
  const [composeOutput, setComposeOutput] = useState('');
  const [composeRunning, setComposeRunning] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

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
        (prev) => prev + `\n[ERROR] ${e instanceof Error ? e.message : 'Compose failed'}\n`
      );
    } finally {
      setComposeRunning(false);
    }
  };

  const loadDir = async (path: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFiles(nodeId, path);
      setCurrentPath(res.path);
      setEntries(res.entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setCurrentPath('/');
    void loadDir('/');
  }, [nodeId]);

  const handleOpen = async (entry: FileEntry) => {
    if (entry.isDir) {
      void loadDir(entry.path);
      return;
    }
    try {
      const res = await api.readFile(nodeId, entry.path);
      setEditingPath(res.path);
      setEditorContent(res.content);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Cannot open file');
    }
  };

  const handleSave = async () => {
    if (!editingPath) return;
    setSaving(true);
    try {
      await api.saveFile(nodeId, editingPath, editorContent);
      setEditingPath(null);
      void loadDir(currentPath);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      await api.uploadFiles(nodeId, currentPath, files);
      void loadDir(currentPath);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMkdir = async () => {
    const name = prompt('새 폴더 이름을 입력하세요:');
    if (!name || !name.trim()) return;
    const target =
      currentPath === '/' ? `/${name.trim()}` : `${currentPath}/${name.trim()}`;
    try {
      await api.mkdir(nodeId, target);
      void loadDir(currentPath);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to create folder');
    }
  };

  const handleRename = async (entry: FileEntry) => {
    const newName = prompt('새 이름을 입력하세요:', entry.name);
    if (!newName || !newName.trim() || newName === entry.name) return;
    const parent =
      currentPath === '/' ? '' : currentPath;
    const target = `${parent}/${newName.trim()}`;
    try {
      await api.renameFile(nodeId, entry.path, target);
      void loadDir(currentPath);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Rename failed');
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    if (!confirm(`정말 삭제하시겠습니까?\n${entry.path}`)) return;
    try {
      await api.deleteFile(nodeId, entry.path);
      void loadDir(currentPath);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const segments = currentPath.split('/').filter(Boolean);

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-800 bg-slate-900/60">
        {/* Breadcrumbs */}
        <div className="flex items-center gap-1 text-sm overflow-x-auto">
          <button
            onClick={() => loadDir('/')}
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 text-slate-300"
          >
            <Home className="w-4 h-4" />
            <span>root</span>
          </button>
          {segments.map((seg, idx) => {
            const segPath = '/' + segments.slice(0, idx + 1).join('/');
            return (
              <React.Fragment key={segPath}>
                <ChevronRight className="w-4 h-4 text-slate-600 shrink-0" />
                <button
                  onClick={() => loadDir(segPath)}
                  className="px-2 py-1 rounded hover:bg-slate-800 text-slate-200 truncate max-w-[180px]"
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleUpload(e.target.files)}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 font-medium"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? '업로드 중...' : '업로드'}</span>
          </button>
          <button
            onClick={handleMkdir}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            <FolderPlus className="w-4 h-4" />
            <span>새 폴더</span>
          </button>
          <button
            onClick={() => loadDir(currentPath)}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="새로고침"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="m-4 p-3 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* File table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-sm text-left">
          <thead className="text-xs uppercase text-slate-400 bg-slate-900/40 border-b border-slate-800 sticky top-0">
            <tr>
              <th className="px-5 py-3">이름</th>
              <th className="px-4 py-3 w-28">크기</th>
              <th className="px-4 py-3 w-44 hidden md:table-cell">수정일</th>
              <th className="px-4 py-3 w-36 text-right">작업</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {currentPath !== '/' && (
              <tr
                onClick={() => {
                  const parent =
                    '/' + segments.slice(0, -1).join('/');
                  void loadDir(parent);
                }}
                className="hover:bg-slate-800/50 cursor-pointer"
              >
                <td className="px-5 py-2.5 flex items-center gap-2.5 text-slate-300" colSpan={4}>
                  <Folder className="w-4 h-4 text-amber-400" />
                  <span>..</span>
                </td>
              </tr>
            )}
            {entries.map((entry) => (
              <tr key={entry.path} className="hover:bg-slate-800/40 group">
                <td
                  onClick={() => handleOpen(entry)}
                  className="px-5 py-2.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    {entry.isDir ? (
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="text-slate-100 group-hover:text-blue-400 transition-colors truncate">
                      {entry.name}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-2.5 text-slate-400 font-mono text-xs">
                  {entry.isDir ? '-' : formatBytes(entry.size)}
                </td>
                <td className="px-4 py-2.5 text-slate-400 text-xs hidden md:table-cell">
                  {new Date(entry.modTime).toLocaleString()}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <div className="inline-flex items-center gap-1">
                    {!entry.isDir && isComposeFile(entry.name) && (
                      <button
                        onClick={() => runComposeAction(entry.path, 'up')}
                        className="p-1.5 rounded hover:bg-slate-700 text-purple-400 hover:text-purple-300"
                        title="Docker Compose 배포/관리"
                      >
                        <Rocket className="w-4 h-4" />
                      </button>
                    )}
                    {!entry.isDir && (
                      <>
                        <button
                          onClick={() => handleOpen(entry)}
                          className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-blue-400"
                          title="편집"
                        >
                          <FileCode2 className="w-4 h-4" />
                        </button>
                        <a
                          href={api.downloadUrl(nodeId, entry.path)}
                          className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-emerald-400"
                          title="다운로드"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      </>
                    )}
                    <button
                      onClick={() => handleRename(entry)}
                      className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-amber-400"
                      title="이름 변경"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(entry)}
                      className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-red-400"
                      title="삭제"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && entries.length === 0 && (
              <tr>
                <td colSpan={4} className="px-5 py-12 text-center text-slate-500">
                  빈 디렉터리입니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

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
                      await handleSave();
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
                  onClick={handleSave}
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
              className="flex-1 w-full bg-slate-950 text-slate-100 font-mono text-xs p-4 focus:outline-none resize-none leading-relaxed"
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
            <pre className="flex-1 overflow-auto bg-slate-950 p-4 font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
              {composeOutput || (composeRunning ? 'Compose 실행 중...' : '상단 버튼을 눌러 실행하세요.')}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

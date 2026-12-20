import React, { useState } from 'react';
import { Check, Copy, FolderPlus, Send, Share2, Trash2, X } from 'lucide-react';
import { api, ConflictPolicy, NodeStatus } from '../api';

/* 1. Custom New Folder Modal */
export const MkdirModal: React.FC<{
  currentPath: string;
  onConfirm: (name: string) => Promise<void>;
  onClose: () => void;
}> = ({ currentPath, onConfirm, onClose }) => {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onConfirm(name.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FolderPlus className="w-4 h-4 text-amber-400" />
            <span>새 폴더 만들기</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 mb-1.5 truncate">위치: {currentPath}</div>
          <input
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="폴더 이름 입력"
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium"
          >
            {busy ? '생성 중...' : '생성'}
          </button>
        </div>
      </form>
    </div>
  );
};

/* 2. Custom Delete Confirm Modal (Trash vs Permanent) */
export const DeleteConfirmModal: React.FC<{
  paths: string[];
  onTrash: () => Promise<void>;
  onPermanent: () => Promise<void>;
  onClose: () => void;
}> = ({ paths, onTrash, onPermanent, onClose }) => {
  const [busy, setBusy] = useState(false);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-400">
            <Trash2 className="w-4 h-4" />
            <span>{paths.length}개 항목 삭제</span>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="max-h-32 overflow-y-auto bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs font-mono text-slate-300 space-y-1">
          {paths.slice(0, 10).map((p) => (
            <div key={p} className="truncate">
              {p}
            </div>
          ))}
          {paths.length > 10 && (
            <div className="text-slate-500">...외 {paths.length - 10}개 항목</div>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            disabled={busy}
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
          >
            취소
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onPermanent();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-red-900/80 hover:bg-red-800 disabled:opacity-40 text-xs text-red-100"
          >
            영구 삭제
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onTrash();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white"
          >
            휴지통으로 이동
          </button>
        </div>
      </div>
    </div>
  );
};

/* 3. Signed Share Link Modal */
export const ShareLinkModal: React.FC<{
  nodeId: string;
  path: string;
  onClose: () => void;
}> = ({ nodeId, path, onClose }) => {
  const [hours, setHours] = useState(24);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.createShareLink(nodeId, path, hours);
      setShareUrl(`${window.location.origin}${res.path}`);
      setExpiresAt(res.expiresAt);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '링크 생성 실패');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const nativeShare = async () => {
    if (!shareUrl || !canNativeShare) return;
    const fileName = path.split('/').filter(Boolean).pop() || '파일';
    try {
      await navigator.share({
        title: fileName,
        text: `${fileName} 공유 링크`,
        url: shareUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Share2 className="w-4 h-4 text-blue-400" />
            <span>만료 기한부 공유 링크</span>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs font-mono text-slate-400 truncate bg-slate-950 px-3 py-2 rounded-lg border border-slate-800">
          {path}
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-400 shrink-0">유효 기간:</label>
          <select
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className="flex-1 px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200"
          >
            <option value={1}>1시간</option>
            <option value={24}>24시간 (1일)</option>
            <option value={168}>7일</option>
            <option value={720}>30일</option>
          </select>
          <button
            disabled={busy}
            onClick={generate}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium"
          >
            {busy ? '생성 중...' : '링크 생성'}
          </button>
        </div>

        {err && <div className="text-xs text-red-400">{err}</div>}

        {shareUrl && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={shareUrl}
                className="flex-1 px-2.5 py-2 rounded-lg bg-slate-950 border border-emerald-700/70 text-xs font-mono text-emerald-300"
              />
              <button
                onClick={copy}
                className="flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? '복사됨' : '복사'}</span>
              </button>
            </div>
            {canNativeShare && (
              <button
                onClick={nativeShare}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
              >
                <Share2 className="w-4 h-4" />
                <span>카카오톡 · 메신저 · 다른 앱으로 바로 공유</span>
              </button>
            )}
            {expiresAt && (
              <div className="text-[11px] text-slate-500">
                만료 시각: {new Date(expiresAt).toLocaleString()} (로그인 없이 다운로드 가능)
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/* 4. Cross-Node Direct Transfer Modal */
export const TransferNodeModal: React.FC<{
  sourceNodeId: string;
  sourcePath: string;
  nodes: NodeStatus[];
  conflictPolicy: ConflictPolicy;
  onSuccess: (targetName: string) => void;
  onClose: () => void;
}> = ({ sourceNodeId, sourcePath, nodes, conflictPolicy, onSuccess, onClose }) => {
  const candidates = nodes.filter((n) => n.id !== sourceNodeId && n.online);
  const [targetNodeId, setTargetNodeId] = useState(candidates[0]?.id || '');
  const [targetDir, setTargetDir] = useState('/');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetNodeId) return;
    setBusy(true);
    setErr(null);
    try {
      await api.transferBetweenNodes({
        sourceNodeId,
        sourcePath,
        targetNodeId,
        targetDir,
        conflict: conflictPolicy,
      });
      const targetName = candidates.find((c) => c.id === targetNodeId)?.name || targetNodeId;
      onSuccess(targetName);
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : '서버 간 전송 실패');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Send className="w-4 h-4 text-cyan-400" />
            <span>다른 OCI 서버로 직접 전송</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs font-mono text-slate-400 truncate bg-slate-950 px-3 py-2 rounded-lg border border-slate-800">
          원본: {sourcePath}
        </div>

        {candidates.length === 0 ? (
          <div className="text-xs text-amber-400 py-2">
            전송 가능한 다른 온라인 서버가 없습니다.
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs text-slate-400 mb-1">대상 서버</label>
              <select
                value={targetNodeId}
                onChange={(e) => setTargetNodeId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
              >
                {candidates.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.url})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">대상 디렉터리 경로</label>
              <input
                required
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="/shared/work1"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
              />
            </div>
          </>
        )}

        {err && <div className="text-xs text-red-400">{err}</div>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={busy || candidates.length === 0}
            className="px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-medium text-white"
          >
            {busy ? '스트리밍 전송 중...' : '전송 시작'}
          </button>
        </div>
      </form>
    </div>
  );
};

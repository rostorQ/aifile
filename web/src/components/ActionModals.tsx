import React, { useState } from 'react';
import { Check, Copy, FolderPlus, Rocket, Send, Share2, Trash2, X } from 'lucide-react';
import { api, ConflictPolicy, NodeStatus } from '../api';

/* 0. New Compose Stack Modal */
export const NewComposeModal: React.FC<{
  currentPath: string;
  onDeploy: (stackName: string, yamlContent: string) => Promise<void>;
  onClose: () => void;
}> = ({ currentPath, onDeploy, onClose }) => {
  const [stackName, setStackName] = useState('');
  const [yaml, setYaml] = useState(
`services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    labels:
      - "com.centurylinklabs.watchtower.enable=true"
    ports:
      - "8088:80"
`
  );
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stackName.trim()) return;
    setBusy(true);
    try {
      await onDeploy(stackName.trim(), yaml);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl h-[75vh] flex flex-col shadow-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Rocket className="w-4 h-4 text-purple-600" />
            <span>새 Docker Compose 스택 만들기</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 flex-1 flex flex-col min-h-0">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              스택 폴더 이름 (생성 위치: {currentPath === '/' ? '' : currentPath}/{stackName || 'my-stack'}/compose.yaml)
            </label>
            <input
              autoFocus
              required
              value={stackName}
              onChange={(e) => setStackName(e.target.value)}
              placeholder="예: my-service"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
            />
          </div>

          <div className="flex-1 flex flex-col min-h-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">compose.yaml 내용</label>
            <textarea
              required
              value={yaml}
              onChange={(e) => setYaml(e.target.value)}
              spellCheck={false}
              className="flex-1 w-full bg-slate-950 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-100 focus:outline-none resize-none leading-relaxed"
            />
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-100 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={busy || !stackName.trim()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>{busy ? '생성 중...' : '생성 & Compose Up -d'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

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
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FolderPlus className="w-4 h-4 text-amber-500" />
            <span>새 폴더 만들기</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <div className="text-[11px] text-slate-400 mb-1.5 truncate">위치: {currentPath}</div>
          <input
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="폴더 이름 입력"
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white"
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
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-600">
            <Trash2 className="w-4 h-4" />
            <span>선택한 {paths.length}개 항목을 삭제할까요?</span>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 -mt-2">
          휴지통으로 보내면 언제든 다시 복원할 수 있어요.
        </p>
        <div className="max-h-32 overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs font-mono text-slate-700 space-y-1">
          {paths.slice(0, 10).map((p) => (
            <div key={p} className="truncate">
              {p}
            </div>
          ))}
          {paths.length > 10 && (
            <div className="text-slate-400">...외 {paths.length - 10}개 항목</div>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            disabled={busy}
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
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
            className="px-3.5 py-2 rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-40 text-xs font-medium text-red-600"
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
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white"
          >
            휴지통으로 이동
          </button>
        </div>
      </div>
    </div>
  );
};

/* 3. Signed Share Link Modal (with Web Share API) */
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
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Share2 className="w-4 h-4 text-blue-600" />
            <span>만료 기한부 공유 링크</span>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs font-mono text-slate-600 truncate bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
          {path}
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-600 shrink-0">유효 기간:</label>
          <select
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className="flex-1 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
          >
            <option value={1}>1시간</option>
            <option value={24}>24시간 (1일)</option>
            <option value={168}>7일</option>
            <option value={720}>30일</option>
          </select>
          <button
            disabled={busy}
            onClick={generate}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white"
          >
            {busy ? '생성 중...' : '링크 생성'}
          </button>
        </div>

        {err && <div className="text-xs text-red-600">{err}</div>}

        {shareUrl && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={shareUrl}
                className="flex-1 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-800"
              />
              <button
                onClick={copy}
                className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? '복사됨' : '복사'}</span>
              </button>
            </div>
            {canNativeShare && (
              <button
                onClick={nativeShare}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
              >
                <Share2 className="w-4 h-4" />
                <span>카카오톡 · 메신저 · 다른 앱으로 바로 공유</span>
              </button>
            )}
            {expiresAt && (
              <div className="text-[11px] text-slate-400">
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
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Send className="w-4 h-4 text-cyan-600" />
            <span>다른 OCI 서버로 직접 전송</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs font-mono text-slate-600 truncate bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
          원본: {sourcePath}
        </div>

        {candidates.length === 0 ? (
          <div className="text-xs text-amber-600 py-2">
            전송 가능한 다른 온라인 서버가 없습니다.
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">대상 서버</label>
              <select
                value={targetNodeId}
                onChange={(e) => setTargetNodeId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
              >
                {candidates.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.url})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">대상 디렉터리 경로</label>
              <input
                required
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="/opt/stacks"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900"
              />
            </div>
          </>
        )}

        {err && <div className="text-xs text-red-600">{err}</div>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={busy || candidates.length === 0}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white"
          >
            {busy ? '스트리밍 전송 중...' : '전송 시작'}
          </button>
        </div>
      </form>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { api, formatBytes, TrashItem } from '../api';
import { FileTypeIcon } from '../lib/fileIcons';

interface Props {
  nodeId: string;
  onRestored: () => void;
  onClose: () => void;
}

export const TrashModal: React.FC<Props> = ({ nodeId, onRestored, onClose }) => {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listTrash(nodeId);
      setItems(res.items || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [nodeId]);

  const handleRestore = async (id: string) => {
    setBusy(true);
    try {
      await api.restoreTrash(nodeId, [id]);
      onRestored();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOne = async (id: string) => {
    setBusy(true);
    try {
      await api.deleteTrash(nodeId, { id });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleEmptyAll = async () => {
    setBusy(true);
    try {
      await api.deleteTrash(nodeId, { all: true });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[80vh] flex flex-col shadow-xl">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-red-500" />
            <h3 className="font-semibold text-sm text-slate-900">
              휴지통 ({items.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <button
                disabled={busy}
                onClick={handleEmptyAll}
                className="px-2.5 py-1.5 rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-40 text-xs text-red-600 font-medium"
              >
                휴지통 비우기
              </button>
            )}
            <button
              onClick={load}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"
              title="새로고침"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {items.map((item) => (
            <div
              key={item.id}
              className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileTypeIcon name={item.name} isDir={item.isDir} />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-800 truncate">{item.name}</div>
                  <div className="text-[11px] text-slate-400 truncate">
                    원래 위치: {item.origPath} ·{' '}
                    {item.isDir ? '폴더' : formatBytes(item.size)} ·{' '}
                    {new Date(item.deletedAt).toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  disabled={busy}
                  onClick={() => handleRestore(item.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 text-xs font-medium text-emerald-700"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>복원</span>
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleDeleteOne(item.id)}
                  className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 disabled:opacity-40"
                  title="영구 삭제"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
          {!loading && items.length === 0 && (
            <div className="py-14 text-center space-y-1.5">
              <div className="text-sm font-semibold text-slate-700">휴지통이 깨끗해요</div>
              <div className="text-xs text-slate-400">
                삭제한 파일은 여기에 임시 보관되며 원할 때 복원할 수 있습니다.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

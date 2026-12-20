import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytes } from '../api';
import { TransferItem } from '../lib/uploadManager';

interface Props {
  items: TransferItem[];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
  onClearFinished: () => void;
}

function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '';
  if (sec < 60) return `${sec}초 남음`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}분 ${s}초 남음`;
}

export const TransferDrawer: React.FC<Props> = ({
  items,
  onPause,
  onResume,
  onRetry,
  onCancel,
  onClearFinished,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (items.length === 0) return null;

  const activeItems = items.filter(
    (i) => i.status === 'uploading' || i.status === 'queued' || i.status === 'paused'
  );
  const completedCount = items.filter(
    (i) => i.status === 'completed' || i.status === 'skipped'
  ).length;
  const errorCount = items.filter((i) => i.status === 'error').length;

  const totalBytes = items.reduce((acc, i) => acc + i.totalSize, 0);
  const uploadedBytes = items.reduce((acc, i) => acc + i.uploadedBytes, 0);
  const overallPct = totalBytes > 0 ? Math.min(100, (uploadedBytes / totalBytes) * 100) : 100;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[380px] max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col">
      {/* Header */}
      <div
        onClick={() => setCollapsed((c) => !c)}
        className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between cursor-pointer select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <UploadCloud className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="text-xs font-semibold text-slate-800 truncate">
            {activeItems.length > 0
              ? `전송 중 (${completedCount}/${items.length})`
              : errorCount > 0
              ? `전송 완료 (${errorCount}건 실패)`
              : `전송 완료 (${completedCount}건)`}
          </span>
          {activeItems.length > 0 && (
            <span className="text-[11px] font-mono text-blue-600 font-semibold">
              {overallPct.toFixed(0)}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {completedCount > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClearFinished();
              }}
              className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-400 hover:text-slate-700"
              title="완료 항목 지우기"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-400">
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Overall progress bar */}
      {activeItems.length > 0 && (
        <div className="h-1 bg-slate-100 w-full">
          <div
            className="h-full bg-slate-900 transition-all duration-200"
            style={{ width: `${overallPct}%` }}
          />
        </div>
      )}

      {/* Queue list */}
      {!collapsed && (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {items.map((item) => {
            const pct =
              item.totalSize > 0
                ? Math.min(100, (item.uploadedBytes / item.totalSize) * 100)
                : item.status === 'completed'
                ? 100
                : 0;

            return (
              <div key={item.id} className="px-4 py-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-slate-800 font-medium truncate" title={item.relativePath}>
                      {item.relativePath}
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                      <span className="font-mono">
                        {formatBytes(item.uploadedBytes)} / {formatBytes(item.totalSize)}
                      </span>
                      {item.status === 'uploading' && item.speedBps > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-blue-600">
                            {formatBytes(item.speedBps)}/s
                          </span>
                          {item.etaSeconds !== null && (
                            <span className="text-slate-400">{formatEta(item.etaSeconds)}</span>
                          )}
                        </>
                      )}
                      {item.status === 'queued' && <span className="text-slate-400">대기 중</span>}
                      {item.status === 'paused' && <span className="text-amber-600">일시정지</span>}
                      {item.status === 'skipped' && (
                        <span className="text-slate-400 flex items-center gap-0.5">
                          <SkipForward className="w-3 h-3" /> 건너뜀
                        </span>
                      )}
                      {item.status === 'canceled' && <span className="text-slate-400">취소됨</span>}
                    </div>
                  </div>

                  {/* Row controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    {item.status === 'uploading' && (
                      <button
                        onClick={() => onPause(item.id)}
                        className="p-1 rounded-lg hover:bg-slate-100 text-amber-600"
                        title="일시정지"
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {item.status === 'paused' && (
                      <button
                        onClick={() => onResume(item.id)}
                        className="p-1 rounded-lg hover:bg-slate-100 text-emerald-600"
                        title="재개"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(item.status === 'error' || item.status === 'canceled') && (
                      <button
                        onClick={() => onRetry(item.id)}
                        className="p-1 rounded-lg hover:bg-slate-100 text-blue-600"
                        title="재시도"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(item.status === 'uploading' ||
                      item.status === 'queued' ||
                      item.status === 'paused') && (
                      <button
                        onClick={() => onCancel(item.id)}
                        className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-red-500"
                        title="취소"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {item.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    )}
                    {item.status === 'error' && (
                      <AlertCircle className="w-4 h-4 text-red-500" />
                    )}
                  </div>
                </div>

                {(item.status === 'uploading' || item.status === 'paused') && (
                  <div className="h-1 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        item.status === 'paused' ? 'bg-amber-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}

                {item.error && (
                  <div className="text-[11px] text-red-500 truncate" title={item.error}>
                    {item.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

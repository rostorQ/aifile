import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, RotateCcw, Share2, X } from 'lucide-react';
import { api, FileEntry, formatBytes } from '../api';
import { FileTypeIcon, getPreviewKind } from '../lib/fileIcons';

interface Props {
  nodeId: string;
  entries: FileEntry[];
  current: FileEntry;
  onSelect: (entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => void;
  onShare: (entry: FileEntry) => void;
  onClose: () => void;
}

export const PreviewModal: React.FC<Props> = ({
  nodeId,
  entries,
  current,
  onSelect,
  onDownload,
  onShare,
  onClose,
}) => {
  const previewables = entries.filter((e) => {
    const k = getPreviewKind(e.name, e.isDir);
    return k === 'image' || k === 'pdf' || k === 'video' || k === 'audio';
  });
  const idx = previewables.findIndex((e) => e.path === current.path);
  const hasPrev = idx > 0;
  const hasNext = idx >= 0 && idx < previewables.length - 1;

  // Touch zoom & swipe state
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const touchRef = useRef<{
    startX: number;
    startY: number;
    startDist: number;
    startScale: number;
    startOffsetX: number;
    startOffsetY: number;
    lastTapAt: number;
    isPinch: boolean;
  }>({
    startX: 0,
    startY: 0,
    startDist: 0,
    startScale: 1,
    startOffsetX: 0,
    startOffsetY: 0,
    lastTapAt: 0,
    isPinch: false,
  });

  // Reset zoom when switching files
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [current.path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && hasPrev) onSelect(previewables[idx - 1]);
      if (e.key === 'ArrowRight' && hasNext) onSelect(previewables[idx + 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasPrev, hasNext, idx, previewables, onSelect, onClose]);

  const kind = getPreviewKind(current.name, current.isDir);
  const url = api.previewUrl(nodeId, current.path);

  const getDistance = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const onTouchStart = (e: React.TouchEvent) => {
    const st = touchRef.current;
    if (e.touches.length === 2 && kind === 'image') {
      st.isPinch = true;
      st.startDist = getDistance(e.touches[0], e.touches[1]);
      st.startScale = scale;
      return;
    }
    if (e.touches.length === 1) {
      st.isPinch = false;
      st.startX = e.touches[0].clientX;
      st.startY = e.touches[0].clientY;
      st.startOffsetX = offset.x;
      st.startOffsetY = offset.y;

      // Double-tap to toggle 1x <-> 2.5x zoom on images
      if (kind === 'image') {
        const now = Date.now();
        if (now - st.lastTapAt < 280) {
          if (scale > 1) {
            setScale(1);
            setOffset({ x: 0, y: 0 });
          } else {
            setScale(2.5);
          }
          st.lastTapAt = 0;
        } else {
          st.lastTapAt = now;
        }
      }
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const st = touchRef.current;
    if (e.touches.length === 2 && st.isPinch && kind === 'image') {
      const dist = getDistance(e.touches[0], e.touches[1]);
      if (st.startDist > 0) {
        const nextScale = Math.max(1, Math.min(4, st.startScale * (dist / st.startDist)));
        setScale(nextScale);
        if (nextScale === 1) setOffset({ x: 0, y: 0 });
      }
      return;
    }
    if (e.touches.length === 1 && scale > 1 && kind === 'image') {
      const dx = e.touches[0].clientX - st.startX;
      const dy = e.touches[0].clientY - st.startY;
      setOffset({ x: st.startOffsetX + dx, y: st.startOffsetY + dy });
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const st = touchRef.current;
    if (st.isPinch) {
      st.isPinch = false;
      return;
    }
    // Horizontal swipe to switch prev/next file when not zoomed in
    if (scale === 1 && e.changedTouches.length === 1) {
      const dx = e.changedTouches[0].clientX - st.startX;
      const dy = e.changedTouches[0].clientY - st.startY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx > 0 && hasPrev) onSelect(previewables[idx - 1]);
        else if (dx < 0 && hasNext) onSelect(previewables[idx + 1]);
      }
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col"
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="px-3 md:px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FileTypeIcon name={current.name} isDir={false} className="w-5 h-5" />
          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-100 truncate">{current.name}</div>
            <div className="text-[11px] text-slate-400 font-mono">
              {formatBytes(current.size)}
              {previewables.length > 1 && ` · ${idx + 1}/${previewables.length}`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {scale > 1 && (
            <button
              onClick={() => {
                setScale(1);
                setOffset({ x: 0, y: 0 });
              }}
              className="flex items-center gap-1 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-amber-300"
              title="100% 초기화"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{Math.round(scale * 100)}%</span>
            </button>
          )}
          <button
            onClick={() => onShare(current)}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 min-h-[40px]"
          >
            <Share2 className="w-4 h-4" />
            <span className="hidden sm:inline">공유</span>
          </button>
          <button
            onClick={() => onDownload(current)}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs text-white font-medium min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">다운로드</span>
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white min-w-[40px] min-h-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Content Area with Touch Swipe & Pinch Zoom */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        className="relative flex-1 flex items-center justify-center p-2 md:p-4 overflow-hidden touch-none"
      >
        {hasPrev && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSelect(previewables[idx - 1]);
            }}
            className="hidden sm:flex absolute left-3 z-10 p-2.5 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-white"
            title="이전 (←)"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          onClick={(e) => e.stopPropagation()}
          className="max-w-full max-h-full flex items-center justify-center w-full h-full"
        >
          {kind === 'image' && (
            <img
              src={url}
              alt={current.name}
              draggable={false}
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                transition: scale === 1 ? 'transform 150ms ease-out' : 'none',
              }}
              className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none"
            />
          )}
          {kind === 'pdf' && (
            <iframe
              src={url}
              title={current.name}
              className="w-full h-full max-w-5xl rounded-lg bg-white border border-slate-700"
            />
          )}
          {kind === 'video' && (
            <video
              src={url}
              controls
              autoPlay
              className="max-w-full max-h-full rounded-lg shadow-2xl"
            />
          )}
          {kind === 'audio' && (
            <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 w-full max-w-md space-y-4">
              <div className="text-sm font-medium text-slate-200 truncate">{current.name}</div>
              <audio src={url} controls autoPlay className="w-full" />
            </div>
          )}
        </div>

        {hasNext && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSelect(previewables[idx + 1]);
            }}
            className="hidden sm:flex absolute right-3 z-10 p-2.5 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-white"
            title="다음 (→)"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
  );
};

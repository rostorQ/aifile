import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Pencil,
  Rocket,
  Scissors,
  Trash2,
} from 'lucide-react';
import { FileEntry } from '../api';

interface Props {
  x: number;
  y: number;
  entry: FileEntry | null;
  selectedCount: number;
  hasClipboard: boolean;
  isCompose: boolean;
  onClose: () => void;
  onOpen: (entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => void;
  onCompose: (entry: FileEntry) => void;
  onRename: (entry: FileEntry) => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: () => void;
}

export const ContextMenu: React.FC<Props> = ({
  x,
  y,
  entry,
  selectedCount,
  hasClipboard,
  isCompose,
  onClose,
  onOpen,
  onDownload,
  onCompose,
  onRename,
  onCopy,
  onCut,
  onPaste,
  onDelete,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const clampedX = Math.min(x, window.innerWidth - rect.width - 8);
    const clampedY = Math.min(y, window.innerHeight - rect.height - 8);
    setPos({
      left: Math.max(8, clampedX),
      top: Math.max(8, clampedY),
    });
  }, [x, y]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  const Item: React.FC<{
    icon: React.ReactNode;
    label: string;
    shortcut?: string;
    danger?: boolean;
    disabled?: boolean;
    onClick: () => void;
  }> = ({ icon, label, shortcut, danger, disabled, onClick }) => (
    <button
      disabled={disabled}
      onClick={() => {
        onClick();
        onClose();
      }}
      className={`w-full flex items-center justify-between gap-4 px-3 py-1.5 text-xs transition-colors disabled:opacity-35 disabled:pointer-events-none ${
        danger
          ? 'text-red-400 hover:bg-red-950/60'
          : 'text-slate-200 hover:bg-slate-800'
      }`}
    >
      <span className="flex items-center gap-2">
        {icon}
        <span>{label}</span>
      </span>
      {shortcut && <span className="text-[10px] font-mono text-slate-500">{shortcut}</span>}
    </button>
  );

  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-52 py-1.5 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl select-none"
    >
      {entry && selectedCount <= 1 && (
        <>
          <Item
            icon={
              entry.isDir ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <FileCode2 className="w-3.5 h-3.5 text-blue-400" />
              )
            }
            label={entry.isDir ? '열기' : '편집'}
            shortcut="Enter"
            onClick={() => onOpen(entry)}
          />
          {!entry.isDir && (
            <Item
              icon={<Download className="w-3.5 h-3.5 text-emerald-400" />}
              label="다운로드"
              onClick={() => onDownload(entry)}
            />
          )}
          {!entry.isDir && isCompose && (
            <Item
              icon={<Rocket className="w-3.5 h-3.5 text-purple-400" />}
              label="Compose 배포"
              onClick={() => onCompose(entry)}
            />
          )}
          <div className="my-1 border-t border-slate-800" />
        </>
      )}

      {selectedCount > 0 && (
        <>
          {entry && selectedCount === 1 && (
            <Item
              icon={<Pencil className="w-3.5 h-3.5 text-slate-400" />}
              label="이름 변경"
              shortcut="F2"
              onClick={() => onRename(entry)}
            />
          )}
          <Item
            icon={<Copy className="w-3.5 h-3.5 text-slate-400" />}
            label={selectedCount > 1 ? `복사 (${selectedCount}개)` : '복사'}
            shortcut="Ctrl+C"
            onClick={onCopy}
          />
          <Item
            icon={<Scissors className="w-3.5 h-3.5 text-slate-400" />}
            label={selectedCount > 1 ? `잘라내기 (${selectedCount}개)` : '잘라내기'}
            shortcut="Ctrl+X"
            onClick={onCut}
          />
        </>
      )}

      <Item
        icon={<ClipboardPaste className="w-3.5 h-3.5 text-slate-400" />}
        label="여기에 붙여넣기"
        shortcut="Ctrl+V"
        disabled={!hasClipboard}
        onClick={onPaste}
      />

      {selectedCount > 0 && (
        <>
          <div className="my-1 border-t border-slate-800" />
          <Item
            icon={<Trash2 className="w-3.5 h-3.5" />}
            label={selectedCount > 1 ? `삭제 (${selectedCount}개)` : '삭제'}
            shortcut="Del"
            danger
            onClick={onDelete}
          />
        </>
      )}
    </div>
  );
};

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  Pencil,
  Rocket,
  Scissors,
  Send,
  Share2,
  Trash2,
} from 'lucide-react';
import { FileEntry } from '../api';
import { FileTypeIcon } from '../lib/fileIcons';

interface Props {
  x: number;
  y: number;
  entry: FileEntry | null;
  selectedCount: number;
  hasClipboard: boolean;
  isCompose: boolean;
  canPreview: boolean;
  hasOtherNodes: boolean;
  onClose: () => void;
  onPreview: (entry: FileEntry) => void;
  onOpen: (entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => void;
  onDownloadZip: () => void;
  onShare: (entry: FileEntry) => void;
  onTransferNode: (entry: FileEntry) => void;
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
  canPreview,
  hasOtherNodes,
  onClose,
  onPreview,
  onOpen,
  onDownload,
  onDownloadZip,
  onShare,
  onTransferNode,
  onCompose,
  onRename,
  onCopy,
  onCut,
  onPaste,
  onDelete,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (isMobile) return;
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const clampedX = Math.min(x, window.innerWidth - rect.width - 8);
    const clampedY = Math.min(y, window.innerHeight - rect.height - 8);
    setPos({
      left: Math.max(8, clampedX),
      top: Math.max(8, clampedY),
    });
  }, [x, y, isMobile]);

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
      className={`w-full flex items-center justify-between gap-4 transition-colors disabled:opacity-35 disabled:pointer-events-none ${
        isMobile ? 'px-5 min-h-[48px] text-sm active:bg-slate-800' : 'px-3 py-1.5 text-xs'
      } ${danger ? 'text-red-400 hover:bg-red-950/60' : 'text-slate-200 hover:bg-slate-800'}`}
    >
      <span className="flex items-center gap-3">
        {icon}
        <span>{label}</span>
      </span>
      {!isMobile && shortcut && (
        <span className="text-[10px] font-mono text-slate-500">{shortcut}</span>
      )}
    </button>
  );

  const iconSize = isMobile ? 'w-5 h-5' : 'w-3.5 h-3.5';

  const menuContent = (
    <>
      {entry && selectedCount <= 1 && (
        <>
          {canPreview && (
            <Item
              icon={<Eye className={`${iconSize} text-emerald-400`} />}
              label="미리보기"
              onClick={() => onPreview(entry)}
            />
          )}
          <Item
            icon={
              entry.isDir ? (
                <FolderOpen className={`${iconSize} text-amber-400`} />
              ) : (
                <FileCode2 className={`${iconSize} text-blue-400`} />
              )
            }
            label={entry.isDir ? '열기' : '텍스트 편집'}
            shortcut="Enter"
            onClick={() => onOpen(entry)}
          />
          {!entry.isDir && (
            <Item
              icon={<Download className={`${iconSize} text-emerald-400`} />}
              label="다운로드"
              onClick={() => onDownload(entry)}
            />
          )}
          {!entry.isDir && (
            <Item
              icon={<Share2 className={`${iconSize} text-blue-400`} />}
              label="공유 링크 생성"
              onClick={() => onShare(entry)}
            />
          )}
          {!entry.isDir && hasOtherNodes && (
            <Item
              icon={<Send className={`${iconSize} text-cyan-400`} />}
              label="다른 서버로 전송"
              onClick={() => onTransferNode(entry)}
            />
          )}
          {!entry.isDir && isCompose && (
            <Item
              icon={<Rocket className={`${iconSize} text-purple-400`} />}
              label="Compose 배포"
              onClick={() => onCompose(entry)}
            />
          )}
          <div className="my-1 border-t border-slate-800" />
        </>
      )}

      {selectedCount > 0 && (
        <>
          <Item
            icon={<Archive className={`${iconSize} text-amber-300`} />}
            label={selectedCount > 1 ? `ZIP 일괄 다운로드 (${selectedCount}개)` : 'ZIP 압축 다운로드'}
            onClick={onDownloadZip}
          />
          {entry && selectedCount === 1 && (
            <Item
              icon={<Pencil className={`${iconSize} text-slate-400`} />}
              label="이름 변경"
              shortcut="F2"
              onClick={() => onRename(entry)}
            />
          )}
          <Item
            icon={<Copy className={`${iconSize} text-slate-400`} />}
            label={selectedCount > 1 ? `복사 (${selectedCount}개)` : '복사'}
            shortcut="Ctrl+C"
            onClick={onCopy}
          />
          <Item
            icon={<Scissors className={`${iconSize} text-slate-400`} />}
            label={selectedCount > 1 ? `잘라내기 (${selectedCount}개)` : '잘라내기'}
            shortcut="Ctrl+X"
            onClick={onCut}
          />
        </>
      )}

      <Item
        icon={<ClipboardPaste className={`${iconSize} text-slate-400`} />}
        label="여기에 붙여넣기"
        shortcut="Ctrl+V"
        disabled={!hasClipboard}
        onClick={onPaste}
      />

      {selectedCount > 0 && (
        <>
          <div className="my-1 border-t border-slate-800" />
          <Item
            icon={<Trash2 className={iconSize} />}
            label={selectedCount > 1 ? `삭제 (${selectedCount}개)` : '삭제'}
            shortcut="Del"
            danger
            onClick={onDelete}
          />
        </>
      )}
    </>
  );

  // Mobile: Thumb-friendly Bottom Sheet
  if (isMobile) {
    return (
      <div
        onClick={onClose}
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-end"
      >
        <div
          ref={menuRef}
          onClick={(e) => e.stopPropagation()}
          className="w-full bg-slate-900 border-t border-slate-700 rounded-t-2xl shadow-2xl max-h-[82dvh] flex flex-col pb-[env(safe-area-inset-bottom)]"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <div className="w-10 h-1 rounded-full bg-slate-700" />
          </div>
          {entry && (
            <div className="px-5 py-2.5 border-b border-slate-800 flex items-center gap-2.5 min-w-0">
              <FileTypeIcon name={entry.name} isDir={entry.isDir} className="w-5 h-5" />
              <span className="text-sm font-semibold text-slate-100 truncate">
                {selectedCount > 1 ? `${selectedCount}개 항목 선택됨` : entry.name}
              </span>
            </div>
          )}
          <div className="overflow-y-auto py-1">{menuContent}</div>
        </div>
      </div>
    );
  }

  // Desktop: Clamped Floating Context Menu
  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-56 py-1.5 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl select-none"
    >
      {menuContent}
    </div>
  );
};

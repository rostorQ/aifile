import React from 'react';
import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Rocket,
} from 'lucide-react';

export type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'none';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogg', 'mov', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'oga']);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst']);
const SHEET_EXTS = new Set(['csv', 'tsv', 'xlsx', 'xls', 'ods']);
const CODE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'go', 'py', 'rs', 'java', 'c', 'cpp', 'h',
  'sh', 'bash', 'zsh', 'json', 'yml', 'yaml', 'toml', 'xml', 'html', 'htm', 'css', 'scss',
  'sql', 'env', 'conf', 'cfg', 'ini', 'properties', 'gitignore', 'dockerignore',
]);
const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'log', ...CODE_EXTS, 'csv', 'tsv']);

export function getExtension(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot > 0 ? lower.slice(dot + 1) : '';
}

export function isComposeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    (lower.includes('compose') ||
      lower === 'docker-compose.yml' ||
      lower === 'docker-compose.yaml') &&
    (lower.endsWith('.yml') || lower.endsWith('.yaml'))
  );
}

export function getPreviewKind(name: string, isDir: boolean): PreviewKind {
  if (isDir) return 'none';
  const lower = name.toLowerCase();
  if (lower === 'dockerfile' || lower === 'makefile' || lower.startsWith('.env')) {
    return 'text';
  }
  const ext = getExtension(name);
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (TEXT_EXTS.has(ext)) return 'text';
  return 'none';
}

export const FileTypeIcon: React.FC<{
  name: string;
  isDir: boolean;
  className?: string;
}> = ({ name, isDir, className = 'w-4 h-4' }) => {
  if (isDir) {
    return <Folder className={`${className} text-amber-400 shrink-0`} />;
  }
  if (isComposeFile(name)) {
    return <Rocket className={`${className} text-purple-400 shrink-0`} />;
  }
  const ext = getExtension(name);
  if (IMAGE_EXTS.has(ext)) {
    return <FileImage className={`${className} text-emerald-400 shrink-0`} />;
  }
  if (ext === 'pdf') {
    return <FileText className={`${className} text-red-400 shrink-0`} />;
  }
  if (VIDEO_EXTS.has(ext)) {
    return <FileVideo className={`${className} text-pink-400 shrink-0`} />;
  }
  if (AUDIO_EXTS.has(ext)) {
    return <FileAudio className={`${className} text-fuchsia-400 shrink-0`} />;
  }
  if (ARCHIVE_EXTS.has(ext)) {
    return <FileArchive className={`${className} text-amber-300 shrink-0`} />;
  }
  if (SHEET_EXTS.has(ext)) {
    return <FileSpreadsheet className={`${className} text-green-400 shrink-0`} />;
  }
  const lower = name.toLowerCase();
  if (
    CODE_EXTS.has(ext) ||
    lower === 'dockerfile' ||
    lower === 'makefile' ||
    lower.startsWith('.env')
  ) {
    return <FileCode2 className={`${className} text-sky-400 shrink-0`} />;
  }
  return <FileText className={`${className} text-slate-400 shrink-0`} />;
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Box,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderKanban,
  Layers,
  List,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  ContainerStatSummary,
  DockerContainer,
  DockerImage,
  formatBytes,
} from '../api';
import { ContainerTerminal } from './ContainerTerminal';

interface Props {
  nodeId: string;
}

export const DockerManager: React.FC<Props> = ({ nodeId }) => {
  const [subTab, setSubTab] = useState<'containers' | 'images'>('containers');
  const [groupByStack, setGroupByStack] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [images, setImages] = useState<DockerImage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Live logs modal state
  const [logTarget, setLogTarget] = useState<{ id: string; name: string } | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Web terminal modal state
  const [termTarget, setTermTarget] = useState<{ id: string; name: string } | null>(null);

  // Container update modal state
  const [updateTarget, setUpdateTarget] = useState<{ id: string; name: string } | null>(null);
  const [updateOutput, setUpdateOutput] = useState('');
  const [updating, setUpdating] = useState(false);

  // Per-container live CPU/RAM stats
  const [statsMap, setStatsMap] = useState<Record<string, ContainerStatSummary>>({});

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      if (subTab === 'containers') {
        const list = await api.listContainers(nodeId);
        setContainers(list);
      } else {
        const list = await api.listImages(nodeId);
        setImages(list);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Docker API error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [nodeId, subTab]);

  // Poll running container CPU/RAM stats every 4 seconds
  useEffect(() => {
    if (subTab !== 'containers') return;
    let active = true;
    const pollStats = async () => {
      try {
        const res = await api.getAllContainerStats(nodeId);
        if (active) setStatsMap(res.stats || {});
      } catch {
        // ignore transient errors
      }
    };
    void pollStats();
    const timer = setInterval(pollStats, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [nodeId, subTab]);

  // SSE live log stream
  useEffect(() => {
    if (!logTarget) return;
    setLogLines([]);
    const es = new EventSource(api.containerLogsUrl(nodeId, logTarget.id, 200), {
      withCredentials: true,
    });
    es.onmessage = (ev) => {
      try {
        const line = JSON.parse(ev.data) as string;
        setLogLines((prev) => [...prev.slice(-1000), line]);
      } catch {
        setLogLines((prev) => [...prev.slice(-1000), ev.data]);
      }
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [nodeId, logTarget]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [logLines]);

  const handleAction = async (
    c: DockerContainer,
    action: 'start' | 'stop' | 'restart'
  ) => {
    setBusyId(c.Id);
    try {
      await api.containerAction(nodeId, c.Id, action);
      await loadData();
    } catch (e) {
      alert(e instanceof Error ? e.message : `Failed to ${action}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateContainer = async (c: DockerContainer) => {
    const name = c.Names?.[0]?.replace(/^\//, '') || c.Id.slice(0, 12);
    setUpdateTarget({ id: c.Id, name });
    setUpdateOutput('');
    setUpdating(true);
    try {
      await api.updateContainer(nodeId, c.Id, (chunk) => {
        setUpdateOutput((prev) => prev + chunk);
      });
      await loadData();
    } catch (e) {
      setUpdateOutput(
        (prev) => prev + `\n[ERROR] ${e instanceof Error ? e.message : '업데이트 실패'}\n`
      );
    } finally {
      setUpdating(false);
    }
  };

  const handleRemoveContainer = async (c: DockerContainer) => {
    const name = c.Names?.[0]?.replace(/^\//, '') || c.Id.slice(0, 12);
    if (!confirm(`컨테이너 '${name}'을(를) 강제 삭제할까요?`)) return;
    setBusyId(c.Id);
    try {
      await api.removeContainer(nodeId, c.Id, true);
      await loadData();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Remove failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveImage = async (img: DockerImage) => {
    const label = img.RepoTags?.[0] || img.Id.slice(7, 19);
    if (!confirm(`이미지 '${label}'을(를) 삭제할까요?`)) return;
    setBusyId(img.Id);
    try {
      await api.removeImage(nodeId, img.Id, false);
      await loadData();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Image remove failed');
    } finally {
      setBusyId(null);
    }
  };

  // Group containers by Docker Compose project (stack) label
  const groupedContainers = useMemo(() => {
    const map = new Map<string, DockerContainer[]>();
    for (const c of containers) {
      const stack =
        c.Labels?.['com.docker.compose.project'] ||
        c.Labels?.['com.docker.stack.namespace'] ||
        '__standalone__';
      const arr = map.get(stack) || [];
      arr.push(c);
      map.set(stack, arr);
    }
    return Array.from(map.entries())
      .map(([key, list]) => ({
        key,
        label: key === '__standalone__' ? '단독 컨테이너 (Standalone)' : key,
        isStandalone: key === '__standalone__',
        items: list.sort((a, b) =>
          (a.Names?.[0] || a.Id).localeCompare(b.Names?.[0] || b.Id)
        ),
        runningCount: list.filter((c) => c.State === 'running').length,
      }))
      .sort((a, b) => {
        if (a.isStandalone !== b.isStandalone) return a.isStandalone ? 1 : -1;
        return a.label.localeCompare(b.label);
      });
  }, [containers]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleGroupRestart = async (items: DockerContainer[]) => {
    for (const c of items) {
      setBusyId(c.Id);
      try {
        await api.containerAction(nodeId, c.Id, 'restart');
      } catch {
        // continue with remaining containers
      }
    }
    setBusyId(null);
    await loadData();
  };

  const handleGroupUpdate = async (label: string, items: DockerContainer[]) => {
    setUpdateTarget({ id: label, name: `${label} 스택 (${items.length}개)` });
    setUpdateOutput('');
    setUpdating(true);
    try {
      for (const c of items) {
        await api.updateContainer(nodeId, c.Id, (chunk) => {
          setUpdateOutput((prev) => prev + chunk);
        });
      }
      await loadData();
    } catch (e) {
      setUpdateOutput(
        (prev) => prev + `\n[ERROR] ${e instanceof Error ? e.message : '스택 업데이트 실패'}\n`
      );
    } finally {
      setUpdating(false);
    }
  };

  const renderMobileContainerCard = (c: DockerContainer) => {
    const name = c.Names?.[0]?.replace(/^\//, '') || c.Id.slice(0, 12);
    const isRunning = c.State === 'running';
    const cStat = statsMap[c.Id];

    return (
      <div key={c.Id} className="p-3.5 bg-white space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-[15px] text-slate-900 truncate">{name}</div>
            <div className="text-xs font-mono text-slate-400 truncate mt-0.5">{c.Image}</div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
              isRunning
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-500 border border-slate-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isRunning ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {c.State}
          </span>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500">
          <span className="truncate">{c.Status}</span>
          {isRunning && cStat && (
            <span className="font-mono shrink-0 ml-2">
              <b className="text-blue-600">CPU {cStat.cpuPercent.toFixed(0)}%</b> ·{' '}
              <b className="text-purple-600">{formatBytes(cStat.memUsage)}</b>
            </span>
          )}
        </div>

        <div className="grid grid-cols-5 gap-1.5 pt-1">
          {!isRunning ? (
            <button
              disabled={busyId === c.Id}
              onClick={() => handleAction(c, 'start')}
              className="h-9 flex items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200/70 disabled:opacity-40"
              aria-label="시작"
            >
              <Play className="w-4 h-4" />
            </button>
          ) : (
            <button
              disabled={busyId === c.Id}
              onClick={() => handleAction(c, 'stop')}
              className="h-9 flex items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70 disabled:opacity-40"
              aria-label="중지"
            >
              <Square className="w-4 h-4" />
            </button>
          )}
          <button
            disabled={busyId === c.Id}
            onClick={() => handleAction(c, 'restart')}
            className="h-9 flex items-center justify-center rounded-xl bg-slate-50 text-blue-600 border border-slate-200/80 disabled:opacity-40"
            aria-label="재시작"
          >
            <RotateCw className="w-4 h-4" />
          </button>
          <button
            disabled={busyId === c.Id || updating}
            onClick={() => void handleUpdateContainer(c)}
            className="h-9 flex items-center justify-center rounded-xl bg-purple-50 text-purple-600 border border-purple-200/70 disabled:opacity-40"
            aria-label="업데이트"
          >
            <ArrowUpCircle className="w-4 h-4" />
          </button>
          <button
            onClick={() => setLogTarget({ id: c.Id, name })}
            className="h-9 flex items-center justify-center rounded-xl bg-slate-50 text-slate-600 border border-slate-200/80"
            aria-label="로그"
          >
            <FileText className="w-4 h-4" />
          </button>
          {isRunning ? (
            <button
              onClick={() => setTermTarget({ id: c.Id, name })}
              className="h-9 flex items-center justify-center rounded-xl bg-cyan-50 text-cyan-700 border border-cyan-200/70"
              aria-label="터미널"
            >
              <Terminal className="w-4 h-4" />
            </button>
          ) : (
            <button
              disabled={busyId === c.Id}
              onClick={() => handleRemoveContainer(c)}
              className="h-9 flex items-center justify-center rounded-xl bg-red-50 text-red-500 border border-red-200/70 disabled:opacity-40"
              aria-label="삭제"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderContainerRow = (c: DockerContainer) => {
    const name = c.Names?.[0]?.replace(/^\//, '') || c.Id.slice(0, 12);
    const isRunning = c.State === 'running';
    const cStat = statsMap[c.Id];
    const ports = (c.Ports || [])
      .filter((p) => p.PublicPort)
      .map((p) => `${p.PublicPort}→${p.PrivatePort}/${p.Type}`)
      .join(', ');

    return (
      <tr key={c.Id} className="hover:bg-slate-50/80">
        <td className="px-5 py-3.5">
          <div className="font-semibold text-[15px] text-slate-900">{name}</div>
          <div className="text-xs font-mono text-slate-400 mt-0.5">{c.Id.slice(0, 12)}</div>
        </td>
        <td className="px-4 py-3.5">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
              isRunning
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-500 border border-slate-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isRunning ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {c.State}
          </span>
          <div className="text-xs text-slate-500 mt-1">{c.Status}</div>
        </td>
        <td className="px-4 py-3.5 hidden sm:table-cell font-mono text-sm">
          {isRunning && cStat ? (
            <div className="space-y-0.5">
              <div className="text-blue-600">CPU {cStat.cpuPercent.toFixed(1)}%</div>
              <div className="text-purple-600">RAM {formatBytes(cStat.memUsage)}</div>
            </div>
          ) : (
            <span className="text-slate-300">-</span>
          )}
        </td>
        <td className="px-4 py-3.5 text-sm font-mono text-slate-600 hidden lg:table-cell max-w-[260px] truncate">
          {c.Image}
        </td>
        <td className="px-4 py-3.5 text-sm font-mono text-slate-500 hidden md:table-cell">
          {ports || '-'}
        </td>
        <td className="px-4 py-3 text-right">
          <div className="inline-flex items-center gap-1">
            {!isRunning ? (
              <button
                disabled={busyId === c.Id}
                onClick={() => handleAction(c, 'start')}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-emerald-600 disabled:opacity-40"
                title="시작"
              >
                <Play className="w-4 h-4" />
              </button>
            ) : (
              <button
                disabled={busyId === c.Id}
                onClick={() => handleAction(c, 'stop')}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-amber-600 disabled:opacity-40"
                title="중지"
              >
                <Square className="w-4 h-4" />
              </button>
            )}
            <button
              disabled={busyId === c.Id}
              onClick={() => handleAction(c, 'restart')}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-blue-600 disabled:opacity-40"
              title="재시작"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              disabled={busyId === c.Id || updating}
              onClick={() => void handleUpdateContainer(c)}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-purple-600 hover:text-purple-700 disabled:opacity-40"
              title="최신 이미지로 업데이트"
            >
              <ArrowUpCircle className="w-4 h-4" />
            </button>
            <button
              onClick={() => setLogTarget({ id: c.Id, name })}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900"
              title="실시간 로그"
            >
              <FileText className="w-4 h-4" />
            </button>
            {isRunning && (
              <button
                onClick={() => setTermTarget({ id: c.Id, name })}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-cyan-600 hover:text-cyan-700"
                title="웹 터미널 (Exec)"
              >
                <Terminal className="w-4 h-4" />
              </button>
            )}
            <button
              disabled={busyId === c.Id}
              onClick={() => handleRemoveContainer(c)}
              className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 disabled:opacity-40"
              title="삭제"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="flex flex-col h-full">
      {/* Sub-header (Agy Hub pill segmented control) */}
      <div className="flex items-center justify-between px-4 md:px-5 py-3 border-b border-slate-100 bg-white">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => setSubTab('containers')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              subTab === 'containers'
                ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Box className="w-4 h-4" />
            <span>컨테이너 ({containers.length})</span>
          </button>
          <button
            onClick={() => setSubTab('images')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              subTab === 'images'
                ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>이미지</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {subTab === 'containers' && (
            <button
              onClick={() => setGroupByStack((g) => !g)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-sm font-medium transition-colors ${
                groupByStack
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="스택(기능)별 묶음 보기 전환"
            >
              {groupByStack ? (
                <>
                  <FolderKanban className="w-4 h-4" />
                  <span className="hidden sm:inline">스택별 묶음</span>
                </>
              ) : (
                <>
                  <List className="w-4 h-4" />
                  <span className="hidden sm:inline">전체 나열</span>
                </>
              )}
            </button>
          )}
          <button
            onClick={loadData}
            className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-500"
            title="새로고침"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="m-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-xs">
          {error}
        </div>
      )}

      {/* Containers table (Grouped by Stack or Flat list) */}
      {subTab === 'containers' ? (
        <div className="flex-1 overflow-auto bg-slate-50/40">
          {groupByStack ? (
            <div className="p-3 md:p-4 space-y-3">
              {groupedContainers.map((group) => {
                const isCollapsed = collapsedGroups.has(group.key);
                return (
                  <div
                    key={group.key}
                    className="border border-slate-200/90 rounded-2xl overflow-hidden bg-white shadow-2xs"
                  >
                    {/* Stack Group Header */}
                    <div
                      onClick={() => toggleGroup(group.key)}
                      className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-slate-100/70"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <FolderKanban
                          className={`w-4 h-4 shrink-0 ${
                            group.isStandalone ? 'text-slate-400' : 'text-blue-500'
                          }`}
                        />
                        <span className="font-bold text-base text-slate-900 truncate">
                          {group.label}
                        </span>
                        <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
                          {group.runningCount}/{group.items.length} 실행중
                        </span>
                      </div>

                      <div
                        className="flex items-center gap-1.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          disabled={updating || busyId !== null}
                          onClick={() => void handleGroupRestart(group.items)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs text-slate-700 disabled:opacity-40"
                          title="이 스택 컨테이너 전체 재시작"
                        >
                          <RotateCw className="w-3.5 h-3.5 text-blue-500" />
                          <span className="hidden sm:inline">전체 재시작</span>
                        </button>
                        <button
                          disabled={updating || busyId !== null}
                          onClick={() => void handleGroupUpdate(group.label, group.items)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 border border-purple-200 text-xs font-medium text-purple-700 disabled:opacity-40"
                          title="이 스택 컨테이너 전체 최신 이미지로 업데이트"
                        >
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">스택 업데이트</span>
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <>
                        {/* Mobile Cards */}
                        <div className="md:hidden divide-y divide-slate-100">
                          {group.items.map(renderMobileContainerCard)}
                        </div>
                        {/* Desktop Table */}
                        <div className="hidden md:block overflow-x-auto">
                          <table className="w-full text-sm text-left">
                            <tbody className="divide-y divide-slate-100">
                              {group.items.map(renderContainerRow)}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
              {!loading && containers.length === 0 && (
                <div className="py-12 text-center text-slate-400 text-sm">
                  컨테이너가 없습니다.
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100 bg-white">
                {containers.map(renderMobileContainerCard)}
                {!loading && containers.length === 0 && (
                  <div className="px-5 py-12 text-center text-slate-400 text-sm">
                    컨테이너가 없습니다.
                  </div>
                )}
              </div>
              <table className="hidden md:table w-full text-sm text-left bg-white">
                <thead className="text-[11px] font-semibold text-slate-400 bg-slate-50/80 border-b border-slate-100 sticky top-0">
                  <tr>
                    <th className="px-5 py-2.5">컨테이너</th>
                    <th className="px-4 py-2.5">상태</th>
                    <th className="px-4 py-2.5 hidden sm:table-cell">CPU / RAM</th>
                    <th className="px-4 py-2.5 hidden lg:table-cell">이미지</th>
                    <th className="px-4 py-2.5 hidden md:table-cell">포트</th>
                    <th className="px-4 py-2.5 text-right">제어</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {containers.map(renderContainerRow)}
                  {!loading && containers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-5 py-12 text-center text-slate-400">
                        컨테이너가 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </div>
      ) : (
        /* Images table */
        <div className="flex-1 overflow-auto bg-white">
          <table className="w-full text-sm text-left">
            <thead className="text-[11px] font-semibold text-slate-400 bg-slate-50/80 border-b border-slate-100 sticky top-0">
              <tr>
                <th className="px-5 py-2.5">태그 / 저장소</th>
                <th className="px-4 py-2.5 w-32">ID</th>
                <th className="px-4 py-2.5 w-28">크기</th>
                <th className="px-4 py-2.5 w-24 text-right">삭제</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {images.map((img) => (
                <tr key={img.Id} className="hover:bg-slate-50/80">
                  <td className="px-5 py-3 font-mono text-xs text-slate-800">
                    {img.RepoTags?.join(', ') || '<none>'}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400">
                    {img.Id.replace('sha256:', '').slice(0, 12)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">
                    {formatBytes(img.Size)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      disabled={busyId === img.Id}
                      onClick={() => handleRemoveImage(img)}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 disabled:opacity-40"
                      title="이미지 삭제"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Live Logs Modal */}
      {logTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-5xl h-[80vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2 text-sm font-mono">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <span className="text-slate-100 font-semibold">{logTarget.name}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800">
                  LIVE
                </span>
              </div>
              <button
                onClick={() => setLogTarget(null)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-950 p-4 font-mono text-xs text-slate-300 space-y-0.5">
              {logLines.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap break-all leading-relaxed">
                  {line}
                </div>
              ))}
              {logLines.length === 0 && (
                <div className="text-slate-500">로그 수신 대기 중...</div>
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      )}

      {/* Interactive Web Terminal Modal */}
      {termTarget && (
        <ContainerTerminal
          nodeId={nodeId}
          containerId={termTarget.id}
          containerName={termTarget.name}
          onClose={() => setTermTarget(null)}
        />
      )}

      {/* Container Update Output Modal */}
      {updateTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl h-[65vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2 text-sm font-mono">
                <ArrowUpCircle className="w-4 h-4 text-purple-400" />
                <span className="text-slate-100 font-semibold">{updateTarget.name} 업데이트</span>
                {updating && (
                  <span className="text-xs px-2 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800">
                    진행 중...
                  </span>
                )}
              </div>
              <button
                onClick={() => setUpdateTarget(null)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-slate-950 p-4 font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed select-text">
              {updateOutput || '최신 이미지 확인 중...'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

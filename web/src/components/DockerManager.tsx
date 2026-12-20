import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Box,
  FileText,
  Layers,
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

  return (
    <div className="flex flex-col h-full">
      {/* Sub-header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800 bg-slate-900/60">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSubTab('containers')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium ${
              subTab === 'containers'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Box className="w-4 h-4" />
            <span>컨테이너 ({containers.length})</span>
          </button>
          <button
            onClick={() => setSubTab('images')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium ${
              subTab === 'images'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>이미지</span>
          </button>
        </div>

        <button
          onClick={loadData}
          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          title="새로고침"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && (
        <div className="m-4 p-3 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* Containers table */}
      {subTab === 'containers' ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase text-slate-400 bg-slate-900/40 border-b border-slate-800 sticky top-0">
              <tr>
                <th className="px-5 py-3">컨테이너</th>
                <th className="px-4 py-3">상태</th>
                <th className="px-4 py-3 hidden sm:table-cell">CPU / RAM</th>
                <th className="px-4 py-3 hidden lg:table-cell">이미지</th>
                <th className="px-4 py-3 hidden md:table-cell">포트</th>
                <th className="px-4 py-3 text-right">제어</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {containers.map((c) => {
                const name = c.Names?.[0]?.replace(/^\//, '') || c.Id.slice(0, 12);
                const isRunning = c.State === 'running';
                const cStat = statsMap[c.Id];
                const ports = (c.Ports || [])
                  .filter((p) => p.PublicPort)
                  .map((p) => `${p.PublicPort}→${p.PrivatePort}/${p.Type}`)
                  .join(', ');

                return (
                  <tr key={c.Id} className="hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-100">{name}</div>
                      <div className="text-xs font-mono text-slate-500">
                        {c.Id.slice(0, 12)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          isRunning
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                            : 'bg-slate-800 text-slate-400 border border-slate-700'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isRunning ? 'bg-emerald-400' : 'bg-slate-500'
                          }`}
                        />
                        {c.State}
                      </span>
                      <div className="text-xs text-slate-500 mt-1">{c.Status}</div>
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell font-mono text-xs">
                      {isRunning && cStat ? (
                        <div className="space-y-0.5">
                          <div className="text-blue-300">
                            CPU {cStat.cpuPercent.toFixed(1)}%
                          </div>
                          <div className="text-purple-300">
                            RAM {formatBytes(cStat.memUsage)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-600">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-300 hidden lg:table-cell max-w-[240px] truncate">
                      {c.Image}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-400 hidden md:table-cell">
                      {ports || '-'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {!isRunning ? (
                          <button
                            disabled={busyId === c.Id}
                            onClick={() => handleAction(c, 'start')}
                            className="p-1.5 rounded hover:bg-slate-700 text-emerald-400 disabled:opacity-40"
                            title="시작"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        ) : (
                          <button
                            disabled={busyId === c.Id}
                            onClick={() => handleAction(c, 'stop')}
                            className="p-1.5 rounded hover:bg-slate-700 text-amber-400 disabled:opacity-40"
                            title="중지"
                          >
                            <Square className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          disabled={busyId === c.Id}
                          onClick={() => handleAction(c, 'restart')}
                          className="p-1.5 rounded hover:bg-slate-700 text-blue-400 disabled:opacity-40"
                          title="재시작"
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                        <button
                          disabled={busyId === c.Id || updating}
                          onClick={() => void handleUpdateContainer(c)}
                          className="p-1.5 rounded hover:bg-slate-700 text-purple-400 hover:text-purple-300 disabled:opacity-40"
                          title="최신 이미지로 업데이트"
                        >
                          <ArrowUpCircle className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setLogTarget({ id: c.Id, name })}
                          className="p-1.5 rounded hover:bg-slate-700 text-slate-300 hover:text-white"
                          title="실시간 로그"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                        {isRunning && (
                          <button
                            onClick={() => setTermTarget({ id: c.Id, name })}
                            className="p-1.5 rounded hover:bg-slate-700 text-cyan-400 hover:text-cyan-300"
                            title="웹 터미널 (Exec)"
                          >
                            <Terminal className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          disabled={busyId === c.Id}
                          onClick={() => handleRemoveContainer(c)}
                          className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-red-400 disabled:opacity-40"
                          title="삭제"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && containers.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    컨테이너가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Images table */
        <div className="flex-1 overflow-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase text-slate-400 bg-slate-900/40 border-b border-slate-800 sticky top-0">
              <tr>
                <th className="px-5 py-3">태그 / 저장소</th>
                <th className="px-4 py-3 w-32">ID</th>
                <th className="px-4 py-3 w-28">크기</th>
                <th className="px-4 py-3 w-24 text-right">삭제</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {images.map((img) => (
                <tr key={img.Id} className="hover:bg-slate-800/40">
                  <td className="px-5 py-3 font-mono text-xs text-slate-200">
                    {img.RepoTags?.join(', ') || '<none>'}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400">
                    {img.Id.replace('sha256:', '').slice(0, 12)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">
                    {formatBytes(img.Size)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      disabled={busyId === img.Id}
                      onClick={() => handleRemoveImage(img)}
                      className="p-1.5 rounded hover:bg-slate-700 text-slate-400 hover:text-red-400 disabled:opacity-40"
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

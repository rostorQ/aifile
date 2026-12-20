import React, { useEffect, useState } from 'react';
import { Clock, Cpu, HardDrive, MemoryStick } from 'lucide-react';
import { api, formatBytes, HostStats } from '../api';

interface Props {
  nodeId: string;
}

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function barColor(pct: number): string {
  if (pct >= 85) return 'bg-red-500';
  if (pct >= 65) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export const HostStatsBar: React.FC<Props> = ({ nodeId }) => {
  const [stats, setStats] = useState<HostStats | null>(null);

  useEffect(() => {
    let active = true;
    const fetchStats = async () => {
      try {
        const s = await api.getHostStats(nodeId);
        if (active) setStats(s);
      } catch {
        if (active) setStats(null);
      }
    };
    void fetchStats();
    const timer = setInterval(fetchStats, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [nodeId]);

  if (!stats) return null;

  return (
    <div className="px-4 md:px-6 pb-1 flex flex-wrap items-center gap-2 text-xs">
      {/* CPU */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
        <Cpu className="w-3.5 h-3.5 text-blue-500 shrink-0" />
        <span className="text-slate-500 font-medium">CPU</span>
        <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${barColor(stats.cpuPercent)}`}
            style={{ width: `${Math.min(100, stats.cpuPercent)}%` }}
          />
        </div>
        <span className="font-mono font-medium text-slate-800">
          {stats.cpuPercent.toFixed(1)}%
        </span>
      </div>

      {/* RAM */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
        <MemoryStick className="w-3.5 h-3.5 text-purple-500 shrink-0" />
        <span className="text-slate-500 font-medium">RAM</span>
        <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${barColor(stats.memPercent)}`}
            style={{ width: `${Math.min(100, stats.memPercent)}%` }}
          />
        </div>
        <span className="font-mono font-medium text-slate-800">
          {formatBytes(stats.memUsedBytes)} / {formatBytes(stats.memTotalBytes)}
        </span>
      </div>

      {/* Disk */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
        <HardDrive className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        <span className="text-slate-500 font-medium">Disk</span>
        <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${barColor(stats.diskPercent)}`}
            style={{ width: `${Math.min(100, stats.diskPercent)}%` }}
          />
        </div>
        <span className="font-mono font-medium text-slate-800">
          {formatBytes(stats.diskUsed)} / {formatBytes(stats.diskTotal)}
        </span>
      </div>

      {/* Uptime */}
      <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 text-slate-500 ml-auto">
        <Clock className="w-3.5 h-3.5 text-slate-400" />
        <span>가동</span>
        <span className="font-mono font-medium text-slate-800">
          {formatUptime(stats.uptimeSeconds)}
        </span>
      </div>
    </div>
  );
};

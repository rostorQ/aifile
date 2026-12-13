import React, { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, X } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api } from '../api';

interface Props {
  nodeId: string;
  containerId: string;
  containerName: string;
  onClose: () => void;
}

export const ContainerTerminal: React.FC<Props> = ({
  nodeId,
  containerId,
  containerName,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [shell, setShell] = useState<'/bin/sh' | '/bin/bash'>('/bin/sh');
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed'>('connecting');

  useEffect(() => {
    if (!containerRef.current) return;

    setStatus('connecting');
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: '#020617',
        foreground: '#e2e8f0',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();

    const ws = new WebSocket(api.containerExecWsUrl(nodeId, containerId, shell));
    ws.binaryType = 'arraybuffer';

    const sendResize = () => {
      fitAddon.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'resize',
            cols: term.cols,
            rows: term.rows,
          })
        );
      }
    };

    ws.onopen = () => {
      setStatus('connected');
      sendResize();
      term.focus();
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data));
      } else {
        term.write(String(ev.data));
      }
    };

    ws.onclose = () => {
      setStatus('closed');
      term.writeln('\r\n\x1b[33m[Session closed]\x1b[0m');
    };

    ws.onerror = () => {
      setStatus('closed');
      term.writeln('\r\n\x1b[31m[WebSocket connection error]\x1b[0m');
    };

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    });

    window.addEventListener('resize', sendResize);

    return () => {
      window.removeEventListener('resize', sendResize);
      dataDisposable.dispose();
      ws.close();
      term.dispose();
    };
  }, [nodeId, containerId, shell]);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-5xl h-[80vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5 text-sm">
            <TerminalIcon className="w-4 h-4 text-blue-400" />
            <span className="font-mono font-semibold text-slate-100">{containerName}</span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full border ${
                status === 'connected'
                  ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                  : status === 'connecting'
                  ? 'bg-amber-950 text-amber-400 border-amber-800'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {status.toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs">
              <button
                onClick={() => setShell('/bin/sh')}
                className={`px-2 py-1 rounded ${
                  shell === '/bin/sh' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                /bin/sh
              </button>
              <button
                onClick={() => setShell('/bin/bash')}
                className={`px-2 py-1 rounded ${
                  shell === '/bin/bash' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                /bin/bash
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div ref={containerRef} className="flex-1 bg-slate-950 p-2 overflow-hidden" />
      </div>
    </div>
  );
};

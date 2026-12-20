import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  Container,
  Download,
  FolderOpen,
  Lock,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { api, NodeStatus } from './api';
import { FileBrowser } from './components/FileBrowser';
import { DockerManager } from './components/DockerManager';
import { HostStatsBar } from './components/HostStatsBar';

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [nodes, setNodes] = useState<NodeStatus[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'files' | 'docker'>('files');
  const [showAddModal, setShowAddModal] = useState(false);
  const [mobileServerSheet, setMobileServerSheet] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<
    (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null
  >(null);

  // Add node form
  const [nodeName, setNodeName] = useState('');
  const [nodeUrl, setNodeUrl] = useState('');
  const [nodeToken, setNodeToken] = useState('');
  const [adding, setAdding] = useState(false);

  // Capture PWA beforeinstallprompt event
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(
        e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
      );
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const loadNodes = async () => {
    try {
      const res = await api.listNodes();
      setNodes(res.nodes);
      if (!selectedNodeId && res.nodes.length > 0) {
        setSelectedNodeId(res.nodes[0].id);
      }
    } catch {
      // ignore if unauthenticated
    }
  };

  useEffect(() => {
    api
      .me()
      .then((res) => {
        setAuthenticated(res.authenticated);
        if (res.authenticated) void loadNodes();
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      await api.login(password);
      setAuthenticated(true);
      setPassword('');
      void loadNodes();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : '로그인 실패');
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setAuthenticated(false);
    setNodes([]);
    setSelectedNodeId(null);
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      const added = await api.addNode(nodeName, nodeUrl, nodeToken);
      setNodes((prev) => [...prev, added]);
      setSelectedNodeId(added.id);
      setNodeName('');
      setNodeUrl('');
      setNodeToken('');
      setShowAddModal(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : '서버 추가 실패');
    } finally {
      setAdding(false);
    }
  };

  const handleDeleteNode = async (id: string, name: string) => {
    if (!confirm(`서버 '${name}' 연결을 목록에서 제거할까요?`)) return;
    await api.deleteNode(id);
    setNodes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      if (selectedNodeId === id) {
        setSelectedNodeId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-400 text-base">
        Loading...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5"
        >
          <div className="flex items-center gap-3">
            <img
              src="/favicon.svg"
              alt="DockFile Hub"
              className="w-11 h-11 rounded-xl shadow-sm shrink-0"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">DockFile Hub</h1>
              <p className="text-sm text-slate-500">Multi-Server File & Docker Manager</p>
            </div>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm">
              {loginError}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1.5">
              관리자 비밀번호
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호 입력"
              autoFocus
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400 transition-colors"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 font-semibold text-base text-white transition-colors"
          >
            로그인
          </button>
        </form>
      </div>
    );
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const onlineCount = nodes.filter((n) => n.online).length;

  return (
    <div className="h-[100dvh] flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* ===== MOBILE SLIM HEADER (1-line native app bar) ===== */}
      <header className="md:hidden bg-white border-b border-slate-200/90 px-3 h-14 flex items-center justify-between gap-2 shrink-0">
        <button
          onClick={() => setMobileServerSheet(true)}
          className="flex items-center gap-2 min-w-0 py-1.5 px-2 -ml-1 rounded-xl active:bg-slate-100"
        >
          <img src="/favicon.svg" alt="DockFile" className="w-7 h-7 rounded-lg shrink-0" />
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                selectedNode?.online ? 'bg-emerald-500' : 'bg-red-400'
              }`}
            />
            <span className="font-bold text-[15px] text-slate-900 truncate">
              {selectedNode ? selectedNode.name : '서버 선택'}
            </span>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {installPrompt && (
            <button
              onClick={() => void handleInstallPwa()}
              className="p-2 rounded-xl bg-blue-600 text-white active:bg-blue-700"
              aria-label="앱 설치"
            >
              <Download className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={loadNodes}
            className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-500 active:bg-slate-100"
            aria-label="새로고침"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={handleLogout}
            className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-500 active:bg-slate-100"
            aria-label="화면 잠금"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ===== DESKTOP UNIFIED TOP HEADER ===== */}
      <header className="hidden md:block bg-white border-b border-slate-200/90 px-6 py-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Brand + Server Pills */}
          <div className="flex items-center gap-3 min-w-0 flex-wrap">
            <div className="flex items-center gap-2 shrink-0 pr-1">
              <img
                src="/favicon.svg"
                alt="DockFile Hub"
                className="w-8 h-8 rounded-xl shrink-0"
              />
              <span className="font-bold text-base tracking-tight text-slate-900">
                DockFile Hub
              </span>
              <span
                className={`text-xs font-medium px-2 py-0.5 rounded-full hidden lg:inline-flex items-center gap-1 ${
                  onlineCount > 0
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {onlineCount}/{nodes.length}
              </span>
            </div>

            <div className="h-5 w-px bg-slate-200" />

            <div className="flex items-center gap-1.5 overflow-x-auto max-w-full py-0.5">
              {nodes.map((node) => {
                const active = node.id === selectedNodeId;
                return (
                  <div
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl text-sm cursor-pointer shrink-0 transition-colors border ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 font-semibold shadow-2xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200/80 hover:bg-slate-100 font-medium'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        node.online ? 'bg-emerald-400' : 'bg-red-400'
                      }`}
                    />
                    <span>{node.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteNode(node.id, node.name);
                      }}
                      className={`p-0.5 rounded transition-opacity ${
                        active
                          ? 'text-slate-400 hover:text-red-300 opacity-70 hover:opacity-100'
                          : 'text-slate-400 hover:text-red-500 opacity-0 group-hover:opacity-100'
                      }`}
                      title="서버 제거"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}

              <button
                onClick={() => setShowAddModal(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-dashed border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 text-sm font-medium text-slate-600 shrink-0 transition-colors"
                title="서버 추가"
              >
                <Plus className="w-4 h-4" />
                <span>서버 추가</span>
              </button>
            </div>
          </div>

          {/* Right: Files / Docker Switcher + Install + Refresh + Lock */}
          <div className="flex items-center gap-2 ml-auto">
            {selectedNode && (
              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/70">
                <button
                  onClick={() => setActiveTab('files')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                    activeTab === 'files'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>파일함</span>
                </button>
                <button
                  onClick={() => setActiveTab('docker')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                    activeTab === 'docker'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Container className="w-4 h-4" />
                  <span>도커 관리</span>
                </button>
              </div>
            )}

            {installPrompt && (
              <button
                onClick={() => void handleInstallPwa()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white shadow-2xs transition-colors"
                title="홈 화면에 앱으로 설치"
              >
                <Download className="w-4 h-4" />
                <span>앱 설치</span>
              </button>
            )}

            <button
              onClick={loadNodes}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 transition-colors"
              title="서버 상태 새로고침"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-600 transition-colors"
              title="화면 잠금"
            >
              <Lock className="w-4 h-4" />
              <span className="hidden lg:inline">잠금</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 flex flex-col min-h-0">
        {selectedNode ? (
          <>
            {selectedNode.online && (
              <div className="md:pt-2.5">
                <HostStatsBar nodeId={selectedNode.id} />
              </div>
            )}

            <div className="flex-1 min-h-0 md:px-6 md:pb-5 md:pt-2">
              <div className="h-full bg-white md:border md:border-slate-200/90 md:rounded-2xl md:shadow-sm overflow-hidden flex flex-col">
                {!selectedNode.online ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3.5">
                    <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center">
                      <WifiOff className="w-7 h-7" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-slate-900">
                        {selectedNode.name}에 연결할 수 없어요
                      </h3>
                      <p className="text-sm text-slate-500 max-w-sm">
                        서버 전원이나 Tailscale 연결 상태를 확인한 뒤 다시 시도해 주세요.
                      </p>
                    </div>
                    <button
                      onClick={loadNodes}
                      className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>연결 다시 확인</span>
                    </button>
                  </div>
                ) : activeTab === 'files' ? (
                  <FileBrowser nodeId={selectedNode.id} nodes={nodes} />
                ) : (
                  <DockerManager nodeId={selectedNode.id} />
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400 gap-3.5 p-6">
            <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 flex items-center justify-center shadow-sm">
              <Server className="w-8 h-8 text-slate-400" />
            </div>
            <p className="text-base text-slate-600 font-medium">
              관리할 OCI 서버를 추가하거나 선택해 주세요.
            </p>
            <button
              onClick={() => setShowAddModal(true)}
              className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium shadow-sm"
            >
              + 서버 추가하기
            </button>
          </div>
        )}
      </main>

      {/* ===== MOBILE BOTTOM TAB BAR (Native App Navigation) ===== */}
      {selectedNode && (
        <nav className="md:hidden bg-white border-t border-slate-200/90 grid grid-cols-2 shrink-0 pb-[env(safe-area-inset-bottom)]">
          <button
            onClick={() => setActiveTab('files')}
            className={`h-14 flex flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors ${
              activeTab === 'files' ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            <FolderOpen
              className={`w-5 h-5 ${activeTab === 'files' ? 'text-blue-600' : 'text-slate-400'}`}
            />
            <span>파일함</span>
          </button>
          <button
            onClick={() => setActiveTab('docker')}
            className={`h-14 flex flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors ${
              activeTab === 'docker' ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            <Container
              className={`w-5 h-5 ${activeTab === 'docker' ? 'text-blue-600' : 'text-slate-400'}`}
            />
            <span>도커 관리</span>
          </button>
        </nav>
      )}

      {/* ===== MOBILE SERVER PICKER BOTTOM SHEET ===== */}
      {mobileServerSheet && (
        <div
          onClick={() => setMobileServerSheet(false)}
          className="md:hidden fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-white rounded-t-2xl border-t border-slate-200 shadow-2xl pb-[env(safe-area-inset-bottom)] max-h-[75dvh] flex flex-col"
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <div className="w-10 h-1 rounded-full bg-slate-200" />
            </div>
            <div className="px-5 py-2.5 border-b border-slate-100 flex items-center justify-between">
              <span className="font-bold text-base text-slate-900">
                OCI 서버 선택 ({onlineCount}/{nodes.length})
              </span>
              <button
                onClick={() => {
                  setMobileServerSheet(false);
                  setShowAddModal(true);
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>서버 추가</span>
              </button>
            </div>
            <div className="overflow-y-auto p-3 space-y-1.5">
              {nodes.map((node) => {
                const active = node.id === selectedNodeId;
                return (
                  <div
                    key={node.id}
                    onClick={() => {
                      setSelectedNodeId(node.id);
                      setMobileServerSheet(false);
                    }}
                    className={`flex items-center justify-between px-4 py-3 rounded-2xl border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-800 border-slate-200/80 active:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            node.online ? 'bg-emerald-400' : 'bg-red-400'
                          }`}
                        />
                        <span className="font-semibold text-[15px] truncate">{node.name}</span>
                      </div>
                      <div
                        className={`text-xs font-mono truncate mt-0.5 pl-4 ${
                          active ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {node.url}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteNode(node.id, node.name);
                      }}
                      className={`p-2 rounded-xl ${
                        active ? 'text-slate-300 hover:text-red-300' : 'text-slate-400 hover:text-red-500'
                      }`}
                      aria-label="서버 제거"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Add Node Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleAddNode}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg text-slate-900">OCI 서버(에이전트) 추가</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">서버 이름</label>
              <input
                required
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                placeholder="예: OCI-Server-2"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">
                에이전트 주소 (Tailscale IP 권장)
              </label>
              <input
                required
                value={nodeUrl}
                onChange={(e) => setNodeUrl(e.target.value)}
                placeholder="http://100.x.y.z:9090"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">AGENT_TOKEN</label>
              <input
                required
                type="password"
                value={nodeToken}
                onChange={(e) => setNodeToken(e.target.value)}
                placeholder="에이전트에 설정한 비밀 토큰"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-600"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={adding}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-sm font-medium text-white"
              >
                {adding ? '연결 중...' : '추가'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

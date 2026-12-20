import React, { useEffect, useState } from 'react';
import {
  Container,
  FolderOpen,
  Lock,
  LogOut,
  Menu,
  Pin,
  Plus,
  RefreshCw,
  Server,
  Trash2,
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [navigatePath, setNavigatePath] = useState<string | null>(null);
  const [pinnedPaths, setPinnedPaths] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('dockfile_pins');
      if (saved) return JSON.parse(saved) as string[];
    } catch {
      // ignore
    }
    return ['/shared/work1', '/shared/work2', '/shared/work3'];
  });

  const addPinPath = (path: string) => {
    setPinnedPaths((prev) => {
      if (prev.includes(path)) return prev;
      const next = [...prev, path];
      localStorage.setItem('dockfile_pins', JSON.stringify(next));
      return next;
    });
  };

  const removePinPath = (path: string) => {
    setPinnedPaths((prev) => {
      const next = prev.filter((p) => p !== path);
      localStorage.setItem('dockfile_pins', JSON.stringify(next));
      return next;
    });
  };

  // Add node form
  const [nodeName, setNodeName] = useState('');
  const [nodeUrl, setNodeUrl] = useState('');
  const [nodeToken, setNodeToken] = useState('');
  const [adding, setAdding] = useState(false);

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
      <div className="min-h-screen flex items-center justify-center text-slate-400">
        Loading...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">DockFile Hub</h1>
              <p className="text-xs text-slate-400">Multi-Server File & Docker Manager</p>
            </div>
          </div>

          {loginError && (
            <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-xs">
              {loginError}
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">관리자 비밀번호</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="ADMIN_PASSWORD"
              autoFocus
              required
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 font-medium text-sm text-white transition-colors"
          >
            로그인
          </button>
        </form>
      </div>
    );
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  return (
    <div className="h-[100dvh] flex bg-slate-950 text-slate-100 overflow-hidden">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
        />
      )}

      {/* Left Sidebar: OCI Nodes (slide drawer on mobile, static on md+) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 border-r border-slate-800 bg-slate-900 flex flex-col shrink-0 transform transition-transform duration-200 md:static md:translate-x-0 md:bg-slate-900/70 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-5 h-5 text-blue-400" />
            <span className="font-bold tracking-tight">DockFile Hub</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={loadNodes}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-400"
              title="노드 상태 새로고침"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-400 md:hidden"
              title="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold uppercase text-slate-500">
            <span>OCI 서버 ({nodes.length})</span>
            <button
              onClick={() => {
                setShowAddModal(true);
                setMobileMenuOpen(false);
              }}
              className="text-blue-400 hover:text-blue-300 flex items-center gap-0.5"
            >
              <Plus className="w-3.5 h-3.5" /> 추가
            </button>
          </div>

          {nodes.map((node) => {
            const active = node.id === selectedNodeId;
            return (
              <div
                key={node.id}
                onClick={() => {
                  setSelectedNodeId(node.id);
                  setMobileMenuOpen(false);
                }}
                className={`group flex items-center justify-between px-3 py-2.5 rounded-lg cursor-pointer transition-colors ${
                  active
                    ? 'bg-blue-600/20 border border-blue-500/40 text-white'
                    : 'hover:bg-slate-800/70 text-slate-300 border border-transparent'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        node.online ? 'bg-emerald-400' : 'bg-red-500'
                      }`}
                    />
                    <span className="text-sm font-medium truncate">{node.name}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5 pl-4">
                    {node.url}
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteNode(node.id, node.name);
                  }}
                  className="md:opacity-0 md:group-hover:opacity-100 p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-red-400"
                  title="삭제"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}

          {nodes.length === 0 && (
            <div className="text-xs text-slate-500 px-2 py-6 text-center">
              등록된 서버가 없습니다.
              <br />
              우측 상단 <b>+ 추가</b>로 OCI 에이전트를 연결하세요.
            </div>
          )}

          {/* Pinned / Shared Quick Access Folders */}
          {selectedNode && pinnedPaths.length > 0 && (
            <div className="pt-4 mt-3 border-t border-slate-800/80 space-y-1">
              <div className="px-2 py-1 text-xs font-semibold uppercase text-slate-500">
                빠른 이동 / 공유폴더
              </div>
              {pinnedPaths.map((p) => (
                <div
                  key={p}
                  onClick={() => {
                    setActiveTab('files');
                    setNavigatePath(p);
                    setMobileMenuOpen(false);
                  }}
                  className="group flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-slate-800/70 text-slate-300 cursor-pointer text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate font-mono">{p}</span>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removePinPath(p);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-500 hover:text-red-400"
                    title="고정 해제"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-3 border-t border-slate-800">
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <LogOut className="w-4 h-4" />
            <span>로그아웃</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0">
        {selectedNode ? (
          <>
            {/* Top Bar */}
            <header className="px-3 md:px-5 py-2.5 md:py-3 border-b border-slate-800 bg-slate-900/40 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => setMobileMenuOpen(true)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 md:hidden"
                  title="서버 목록"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <h2 className="font-semibold text-sm md:text-base truncate">{selectedNode.name}</h2>
                <span
                  className={`text-[10px] md:text-xs px-2 py-0.5 rounded-full shrink-0 ${
                    selectedNode.online
                      ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                      : 'bg-red-950 text-red-400 border border-red-800'
                  }`}
                >
                  {selectedNode.online ? 'ONLINE' : 'OFFLINE'}
                </span>
                {selectedNode.online && (
                  <span className="text-xs text-slate-400 hidden lg:inline">
                    Docker: {selectedNode.dockerOk ? '연결됨' : '미연결'}
                  </span>
                )}
              </div>

              <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800">
                <button
                  onClick={() => setActiveTab('files')}
                  className={`flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-md text-xs md:text-sm font-medium transition-colors ${
                    activeTab === 'files'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>파일</span>
                </button>
                <button
                  onClick={() => setActiveTab('docker')}
                  className={`flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-md text-xs md:text-sm font-medium transition-colors ${
                    activeTab === 'docker'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Container className="w-4 h-4" />
                  <span>도커</span>
                </button>
              </div>
            </header>

            {selectedNode.online && <HostStatsBar nodeId={selectedNode.id} />}

            <div className="flex-1 min-h-0">
              {activeTab === 'files' ? (
                <FileBrowser
                  nodeId={selectedNode.id}
                  nodes={nodes}
                  navigatePath={navigatePath}
                  onNavigated={() => setNavigatePath(null)}
                  onPinPath={addPinPath}
                />
              ) : (
                <DockerManager nodeId={selectedNode.id} />
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-3">
            <Server className="w-10 h-10 text-slate-700" />
            <p className="text-sm">좌측에서 관리할 OCI 서버를 선택하거나 추가하세요.</p>
            <button
              onClick={() => setShowAddModal(true)}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
            >
              + 서버 추가하기
            </button>
          </div>
        )}
      </main>

      {/* Add Node Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddNode}
            className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">OCI 서버(에이전트) 추가</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">서버 이름</label>
              <input
                required
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                placeholder="예: OCI-Seoul-2"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                에이전트 주소 (Tailscale IP 권장)
              </label>
              <input
                required
                value={nodeUrl}
                onChange={(e) => setNodeUrl(e.target.value)}
                placeholder="http://100.x.y.z:9090"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm font-mono focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">AGENT_TOKEN</label>
              <input
                required
                type="password"
                value={nodeToken}
                onChange={(e) => setNodeToken(e.target.value)}
                placeholder="에이전트에 설정한 비밀 토큰"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm font-mono focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={adding}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium"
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

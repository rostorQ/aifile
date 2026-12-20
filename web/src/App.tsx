import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Container,
  FolderOpen,
  Lock,
  Menu,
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
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<'files' | 'docker'>('files');
  const [showAddModal, setShowAddModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const toggleNodeExpand = (id: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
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
        const firstId = res.nodes[0].id;
        setSelectedNodeId(firstId);
        setExpandedNodes((prev) => new Set(prev).add(firstId));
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
      setExpandedNodes((prev) => new Set(prev).add(added.id));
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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-400 text-sm">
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
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-bold text-lg shadow-sm">
              D
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">DockFile Hub</h1>
              <p className="text-xs text-slate-500">Multi-Server File & Docker Manager</p>
            </div>
          </div>

          {loginError && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-600 text-xs">
              {loginError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              관리자 비밀번호
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호 입력"
              autoFocus
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400 transition-colors"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 font-medium text-sm text-white transition-colors"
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
    <div className="h-[100dvh] flex bg-slate-50 text-slate-900 overflow-hidden">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[1px] md:hidden"
        />
      )}

      {/* Left Sidebar (Agy Hub clean white style) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 border-r border-slate-200/90 bg-white flex flex-col shrink-0 transform transition-transform duration-200 md:static md:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-xs">
              D
            </div>
            <span className="font-bold text-sm tracking-tight text-slate-900">
              DockFile Hub
            </span>
            <span
              className={`w-2 h-2 rounded-full ${
                onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
              title={`온라인 서버 ${onlineCount}/${nodes.length}`}
            />
          </div>
          <div className="flex items-center gap-0.5">
            <button
              onClick={loadNodes}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
              title="노드 상태 새로고침"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 md:hidden"
              title="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
          {/* OCI Servers Accordion Tree (each server contains Files & Docker) */}
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[11px] font-medium text-slate-400">
              서버 ({nodes.length})
            </span>
            <button
              onClick={() => {
                setShowAddModal(true);
                setMobileMenuOpen(false);
              }}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-900 flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" /> 추가
            </button>
          </div>

          <div className="space-y-1">
            {nodes.map((node) => {
              const isSelectedServer = node.id === selectedNodeId;
              const isExpanded = expandedNodes.has(node.id);
              return (
                <div key={node.id} className="space-y-0.5">
                  <div
                    onClick={() => toggleNodeExpand(node.id)}
                    className={`group flex items-center justify-between px-2 py-2 rounded-xl cursor-pointer transition-colors ${
                      isSelectedServer
                        ? 'bg-slate-100/90 text-slate-900 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          node.online ? 'bg-emerald-500' : 'bg-red-400'
                        }`}
                      />
                      <span className="text-[13px] truncate">{node.name}</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteNode(node.id, node.name);
                      }}
                      className="md:opacity-0 md:group-hover:opacity-100 p-1 rounded-md hover:bg-slate-200/70 text-slate-400 hover:text-red-500 transition-opacity"
                      title="서버 제거"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Server Sub-menu: Files & Docker */}
                  {isExpanded && (
                    <div className="ml-3.5 pl-2.5 border-l border-slate-200 space-y-0.5 py-0.5">
                      <button
                        onClick={() => {
                          setSelectedNodeId(node.id);
                          setActiveTab('files');
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors ${
                          isSelectedServer && activeTab === 'files'
                            ? 'bg-slate-900 text-white font-medium shadow-2xs'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                        <span>파일함</span>
                      </button>
                      <button
                        onClick={() => {
                          setSelectedNodeId(node.id);
                          setActiveTab('docker');
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors ${
                          isSelectedServer && activeTab === 'docker'
                            ? 'bg-slate-900 text-white font-medium shadow-2xs'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Container className="w-3.5 h-3.5 shrink-0" />
                        <span>도커 관리</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {nodes.length === 0 && (
              <div className="text-xs text-slate-400 px-2.5 py-5 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                등록된 서버가 없습니다.
              </div>
            )}
          </div>
        </div>

        {/* Bottom Status Card & Lock Button (Agy Hub signature) */}
        <div className="p-3 border-t border-slate-100 space-y-2">
          {selectedNode && (
            <div className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 truncate">
                  {selectedNode.name}
                </span>
                <span
                  className={`text-[11px] font-medium flex items-center gap-1 shrink-0 ${
                    selectedNode.online ? 'text-emerald-600' : 'text-red-500'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      selectedNode.online ? 'bg-emerald-500' : 'bg-red-500'
                    }`}
                  />
                  {selectedNode.online ? '실시간' : '오프라인'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                서버 {onlineCount}/{nodes.length} · Docker {selectedNode.dockerOk ? 'OK' : 'OFF'}
              </div>
            </div>
          )}

          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 transition-colors"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>화면 잠금</span>
          </button>
        </div>
      </aside>

      {/* Main Content Canvas */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50">
        {selectedNode ? (
          <>
            {/* Clean Page Header (No duplicate top-right tabs) */}
            <header className="px-4 md:px-6 pt-3.5 pb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => setMobileMenuOpen(true)}
                  className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 md:hidden"
                  title="서버 및 메뉴"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <h2 className="font-bold text-base md:text-xl tracking-tight text-slate-900 truncate flex items-center gap-1.5">
                  <span>{selectedNode.name}</span>
                  <span className="text-slate-300 font-normal">/</span>
                  <span className="text-slate-700">
                    {activeTab === 'files' ? '파일함' : '도커 관리'}
                  </span>
                </h2>
                <span
                  className={`text-xs font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                    selectedNode.online
                      ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                      : 'bg-red-50 text-red-600 border border-red-100'
                  }`}
                >
                  {selectedNode.online ? '온라인' : '오프라인'}
                </span>
              </div>
            </header>

            {selectedNode.online && <HostStatsBar nodeId={selectedNode.id} />}

            <div className="flex-1 min-h-0 px-2 md:px-6 pb-3 md:pb-5 pt-2">
              <div className="h-full bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden flex flex-col">
                {!selectedNode.online ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center">
                      <WifiOff className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {selectedNode.name}에 연결할 수 없어요
                      </h3>
                      <p className="text-xs text-slate-500 max-w-xs">
                        서버 전원이나 Tailscale 연결 상태를 확인한 뒤 다시 시도해 주세요.
                      </p>
                    </div>
                    <button
                      onClick={loadNodes}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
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
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400 gap-3 p-6">
            <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 flex items-center justify-center shadow-sm">
              <Server className="w-7 h-7 text-slate-400" />
            </div>
            <p className="text-sm text-slate-600 font-medium">
              관리할 OCI 서버를 추가하거나 선택해 주세요.
            </p>
            <button
              onClick={() => setShowAddModal(true)}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium shadow-sm"
            >
              + 서버 추가하기
            </button>
          </div>
        )}
      </main>

      {/* Add Node Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleAddNode}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base text-slate-900">OCI 서버(에이전트) 추가</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">서버 이름</label>
              <input
                required
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                placeholder="예: OCI-Server-2"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                에이전트 주소 (Tailscale IP 권장)
              </label>
              <input
                required
                value={nodeUrl}
                onChange={(e) => setNodeUrl(e.target.value)}
                placeholder="http://100.x.y.z:9090"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">AGENT_TOKEN</label>
              <input
                required
                type="password"
                value={nodeToken}
                onChange={(e) => setNodeToken(e.target.value)}
                placeholder="에이전트에 설정한 비밀 토큰"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-slate-400"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={adding}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-white"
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

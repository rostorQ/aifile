# DockFile Hub

서로 다른 망에 있는 여러 대의 OCI 서버(Docker 호스트)를 **하나의 웹 대시보드**에서 파일 탐색·편집 및 도커 컨테이너/이미지 관리까지 통합 제어하는 초경량 Go + React 웹 애플리케이션입니다.

## 아키텍처

```text
[브라우저] ──HTTPS(Caddy)──> [OCI 서버 1: Hub + Local Agent]
                                      │ (Tailscale 사설망)
                       ┌──────────────┴──────────────┐
                       ▼                             ▼
              [OCI 서버 2: Agent]           [OCI 서버 3: Agent]
              (100.x.y.2:9090)              (100.x.y.3:9090)
```

- **Agent (`agent/`)**: Go 표준 라이브러리만 사용(외부 의존성 0, ~15MB 이미지). 호스트 파일시스템과 `/var/run/docker.sock`을 직접 제어합니다.
- **Hub (`hub/`)**: 관리자 로그인(서명된 HttpOnly 쿠키), 서버 목록 저장(`/data/nodes.json`), 병렬 헬스체크, 파일 스트리밍·SSE 도커 로그 프록시.
- **Web (`web/`)**: React + Vite + TypeScript + Tailwind CSS. 빌드 후 Hub 이미지에 통합 배포됩니다.

---

## 주요 기능

- **멀티 서버 관리**: 웹 UI에서 OCI 서버(에이전트) 추가/삭제 및 실시간 온라인/Docker 상태 확인
- **실시간 리소스 모니터링**: 호스트 CPU · RAM · Disk · Uptime 실시간 바 + 실행 중인 컨테이너별 CPU/RAM 사용량 표시
- **파일 브라우저 & Compose 배포**: 디렉터리 탐색, 다중 업로드, 스트리밍 다운로드, 폴더 생성, 이름 변경, 삭제, 내장 텍스트 편집기, **`docker-compose.yml` 원클릭 배포(`Up -d` / `Pull & Up` / `Restart` / `Down`) 및 실시간 실행 로그 스트리밍**
- **도커 관리 & 웹 터미널**: 컨테이너 목록/상태 확인, 시작·중지·재시작·삭제, 실시간 SSE 로그 뷰어, **브라우저 내 인터랙티브 웹 터미널(`xterm.js` + `docker exec`, `/bin/sh`·`/bin/bash` 전환)**, 이미지 목록 및 삭제

---

## 배포 가이드 (OCI 3대 서버)

### 1단계: 3대 서버를 Tailscale로 연결
서로 다른 망에 있는 OCI 서버 3대 모두에 Tailscale을 설치해 사설 IP(`100.x.y.z`)로 묶습니다.
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4
```

### 2단계: 원격 OCI 서버 2번, 3번에 Agent 배포
프로젝트 폴더를 복사한 뒤 `.env`를 만들고 실행합니다.
```bash
cp .env.example .env
# .env에서 NODE_NAME, AGENT_TOKEN, HOST_ROOT_DIR, TAILSCALE_IP(2단계에서 확인한 100.x.y.z) 수정
docker compose -f docker-compose.agent.yml up -d --build
```
> **보안 팁:** `TAILSCALE_IP:9090:9090`으로 바인딩되므로 OCI 보안 목록(방화벽)에서 9090 포트를 외부에 열 필요가 전혀 없습니다.

### 3단계: 메인 OCI 서버 1번에 Hub + Local Agent 배포
```bash
cp .env.example .env
# .env에서 ADMIN_PASSWORD, SESSION_SECRET, AGENT_TOKEN, HOST_ROOT_DIR 수정
docker compose -f docker-compose.hub.yml up -d --build
```

### 4단계: 웹 접속 및 서버 2·3번 등록
1. 브라우저에서 `http://<메인서버IP>:8080` 접속 (실운영 시 Caddy/Nginx로 HTTPS 리버스 프록시 권장)
2. `ADMIN_PASSWORD`로 로그인 (메인 서버 1번은 자동 등록되어 있음)
3. 좌측 사이드바 **`+ 추가`** 클릭 → 서버 2번/3번의 `http://<Tailscale IP>:9090`과 `AGENT_TOKEN` 입력

---

## 프로젝트 구조

```text
.
├── agent/                  # Go 경량 에이전트 (파일 + 도커 + 리소스 + Compose + Exec)
│   ├── main.go
│   ├── files.go
│   ├── docker.go
│   ├── stats.go            # 호스트(/proc) & 컨테이너별 CPU/RAM 통계
│   ├── compose.go          # docker compose 스트리밍 실행기
│   ├── exec.go             # WebSocket <-> Docker TTY Exec 브리지
│   ├── go.mod
│   └── Dockerfile
├── hub/                    # Go 중앙 허브 (인증 + 노드 관리 + 스트리밍/WS 프록시)
│   ├── main.go
│   ├── store.go
│   ├── proxy.go
│   ├── go.mod
│   └── Dockerfile
├── web/                    # React + TypeScript + Tailwind 대시보드
│   └── src/
│       ├── api.ts
│       ├── App.tsx
│       └── components/
│           ├── HostStatsBar.tsx
│           ├── FileBrowser.tsx
│           ├── DockerManager.tsx
│           └── ContainerTerminal.tsx
├── docker-compose.hub.yml
├── docker-compose.agent.yml
└── .env.example
```

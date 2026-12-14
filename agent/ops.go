package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

type opsBlockedRule struct {
	pattern *regexp.Regexp
	reason  string
}

// Strict blocklist mirroring Agy Hub server-side policy:
// blocks all file/directory/container/volume/DB deletion & destructive commands.
var opsBlockedRules = []opsBlockedRule{
	{
		pattern: regexp.MustCompile(`(?i)(?:^|[;&|(` + "`" + `]\s*)(?:sudo\s+)?(?:/[\w/.-]*/)?(?:rm|rmdir|unlink|shred|srm|wipe)\b`),
		reason:  "파일·폴더 삭제 명령(rm/rmdir/unlink/shred)은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bfind\b[^\n;|&]*\s-delete\b`),
		reason:  "find -delete 삭제 옵션은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\brsync\b[^\n;|&]*\s--delete(?:-[a-z]+)?\b`),
		reason:  "rsync --delete 삭제 옵션은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\b(?:mkfs(?:\.[a-z0-9]+)?|fdisk|parted|wipefs|truncate)\b`),
		reason:  "디스크 포맷·파일 절단 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bdd\b[^\n;|&]*\bof=`),
		reason:  "dd 쓰기 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bdocker\s+(?:container\s+|image\s+|volume\s+|network\s+)?(?:rm|rmi|prune)\b`),
		reason:  "Docker 삭제·정리(rm/rmi/prune) 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bdocker\s+system\s+prune\b`),
		reason:  "Docker system prune 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bdocker(?:\s+compose|-compose)\s+down\b[^\n;|&]*(?:-v|--volumes|--rmi)`),
		reason:  "docker compose 볼륨/이미지 삭제 옵션은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\bgit\s+(?:clean\b[^\n;|&]*-f|reset\s+--hard)\b`),
		reason:  "git 파괴적 초기화/삭제 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\b(?:shutdown|reboot|poweroff|halt)\b`),
		reason:  "호스트 전원/재부팅 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)\b(?:drop\s+(?:table|database)|truncate\s+table)\b`),
		reason:  "DB 테이블/데이터베이스 삭제 명령은 차단되어 있습니다.",
	},
	{
		pattern: regexp.MustCompile(`(?i)(?:^|[;&|]\s*):\s*>`),
		reason:  "파일 비우기(: >) 명령은 차단되어 있습니다.",
	},
}

func validateSafeOpsCommand(command string) string {
	clean := strings.TrimSpace(command)
	if clean == "" {
		return "실행할 명령어가 비어 있습니다."
	}
	for _, rule := range opsBlockedRules {
		if rule.pattern.MatchString(clean) {
			return rule.reason
		}
	}
	return ""
}

type OpsHandler struct {
	rootDir  string
	nodeName string
}

func NewOpsHandler(rootDir, nodeName string) *OpsHandler {
	return &OpsHandler{
		rootDir:  rootDir,
		nodeName: nodeName,
	}
}

type opsExecRequest struct {
	Command string `json:"command"`
	Workdir string `json:"workdir"`
	Timeout int    `json:"timeout"`
}

const maxOpsOutputBytes = 100 * 1024

func truncateOpsOutput(b []byte) string {
	if len(b) <= maxOpsOutputBytes {
		return string(b)
	}
	return string(b[:maxOpsOutputBytes]) + "\n...(출력 100KB 제한으로 생략됨)"
}

// Exec runs a single non-destructive shell/docker command and returns JSON output.
func (h *OpsHandler) Exec(w http.ResponseWriter, r *http.Request) {
	var req opsExecRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}

	cmdText := strings.TrimSpace(req.Command)
	if reason := validateSafeOpsCommand(cmdText); reason != "" {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"status":    "blocked",
			"exit_code": 126,
			"stdout":    "",
			"stderr":    reason,
			"error":     reason,
			"node_name": h.nodeName,
		})
		return
	}

	timeoutSec := req.Timeout
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	if timeoutSec > 120 {
		timeoutSec = 120
	}

	workdir := strings.TrimSpace(req.Workdir)
	if workdir == "" {
		workdir = h.rootDir
	}
	if info, err := os.Stat(workdir); err != nil || !info.IsDir() {
		workdir = h.rootDir
	}

	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(timeoutSec)*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", cmdText)
	cmd.Dir = workdir

	var stdoutBuf, stderrBuf bytes.Buffer
	cmd.Stdout = &stdoutBuf
	cmd.Stderr = &stderrBuf

	err := cmd.Run()
	exitCode := 0
	status := "done"

	if err != nil {
		status = "failed"
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			exitCode = 124
			if stderrBuf.Len() > 0 {
				stderrBuf.WriteString("\n")
			}
			stderrBuf.WriteString("명령 실행 시간 초과")
		} else {
			var exitErr *exec.ExitError
			if errors.As(err, &exitErr) {
				exitCode = exitErr.ExitCode()
			} else {
				exitCode = 1
				if stderrBuf.Len() == 0 {
					stderrBuf.WriteString(err.Error())
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status":    status,
		"exit_code": exitCode,
		"stdout":    truncateOpsOutput(stdoutBuf.Bytes()),
		"stderr":    truncateOpsOutput(stderrBuf.Bytes()),
		"node_name": h.nodeName,
	})
}

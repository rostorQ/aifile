package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type HostStats struct {
	CPUPercent    float64 `json:"cpuPercent"`
	MemTotalBytes uint64  `json:"memTotalBytes"`
	MemUsedBytes  uint64  `json:"memUsedBytes"`
	MemPercent    float64 `json:"memPercent"`
	DiskTotal     uint64  `json:"diskTotal"`
	DiskUsed      uint64  `json:"diskUsed"`
	DiskPercent   float64 `json:"diskPercent"`
	UptimeSeconds float64 `json:"uptimeSeconds"`
}

type ContainerStatSummary struct {
	ID         string  `json:"id"`
	CPUPercent float64 `json:"cpuPercent"`
	MemUsage   uint64  `json:"memUsage"`
	MemLimit   uint64  `json:"memLimit"`
	MemPercent float64 `json:"memPercent"`
}

type StatsHandler struct {
	rootDir string
	docker  *DockerClient
}

func NewStatsHandler(rootDir string, docker *DockerClient) *StatsHandler {
	return &StatsHandler{rootDir: rootDir, docker: docker}
}

func (h *StatsHandler) HostStats(w http.ResponseWriter, r *http.Request) {
	stats := HostStats{
		CPUPercent:    sampleHostCPU(),
		UptimeSeconds: readUptime(),
	}

	totalMem, availMem := readMemInfo()
	if totalMem > 0 {
		used := totalMem - availMem
		stats.MemTotalBytes = totalMem
		stats.MemUsedBytes = used
		stats.MemPercent = (float64(used) / float64(totalMem)) * 100
	}

	var fs syscall.Statfs_t
	if err := syscall.Statfs(h.rootDir, &fs); err == nil {
		total := fs.Blocks * uint64(fs.Bsize)
		free := fs.Bavail * uint64(fs.Bsize)
		if total > 0 {
			used := total - free
			stats.DiskTotal = total
			stats.DiskUsed = used
			stats.DiskPercent = (float64(used) / float64(total)) * 100
		}
	}

	writeJSON(w, http.StatusOK, stats)
}

func readCPUStat() (idle, total uint64) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return 0, 0
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	if !scanner.Scan() {
		return 0, 0
	}
	fields := strings.Fields(scanner.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0
	}
	for i := 1; i < len(fields); i++ {
		val, err := strconv.ParseUint(fields[i], 10, 64)
		if err != nil {
			continue
		}
		total += val
		if i == 4 || i == 5 { // idle + iowait
			idle += val
		}
	}
	return idle, total
}

func sampleHostCPU() float64 {
	idle1, total1 := readCPUStat()
	time.Sleep(150 * time.Millisecond)
	idle2, total2 := readCPUStat()
	if total2 <= total1 {
		return 0
	}
	totalDelta := float64(total2 - total1)
	idleDelta := float64(idle2 - idle1)
	pct := (1.0 - idleDelta/totalDelta) * 100.0
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return pct
}

func readMemInfo() (totalBytes, availBytes uint64) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		valKB, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			totalBytes = valKB * 1024
		case "MemAvailable:":
			availBytes = valKB * 1024
		}
	}
	return totalBytes, availBytes
}

func readUptime() float64 {
	data, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(fields[0], 64)
	return v
}

// AllContainerStats returns CPU & memory usage for all running containers in parallel.
func (h *StatsHandler) AllContainerStats(w http.ResponseWriter, r *http.Request) {
	resp, err := h.docker.do(r.Context(), http.MethodGet, "/containers/json")
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	var containers []struct {
		ID string `json:"Id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&containers); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	result := make(map[string]ContainerStatSummary, len(containers))
	var mu sync.Mutex
	var wg sync.WaitGroup

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()

	for _, c := range containers {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			st, err := h.fetchContainerStat(ctx, id)
			if err != nil {
				return
			}
			mu.Lock()
			result[id] = st
			mu.Unlock()
		}(c.ID)
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{"stats": result})
}

func (h *StatsHandler) fetchContainerStat(ctx context.Context, id string) (ContainerStatSummary, error) {
	resp, err := h.docker.do(ctx, http.MethodGet, "/containers/"+id+"/stats?stream=false")
	if err != nil {
		return ContainerStatSummary{}, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return ContainerStatSummary{}, err
	}

	var raw struct {
		CPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemCPUUsage uint64 `json:"system_cpu_usage"`
			OnlineCPUs     uint64 `json:"online_cpus"`
		} `json:"cpu_stats"`
		PreCPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemCPUUsage uint64 `json:"system_cpu_usage"`
		} `json:"precpu_stats"`
		MemoryStats struct {
			Usage uint64            `json:"usage"`
			Limit uint64            `json:"limit"`
			Stats map[string]uint64 `json:"stats"`
		} `json:"memory_stats"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return ContainerStatSummary{}, err
	}

	cpuDelta := float64(raw.CPUStats.CPUUsage.TotalUsage - raw.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(raw.CPUStats.SystemCPUUsage - raw.PreCPUStats.SystemCPUUsage)
	cpus := float64(raw.CPUStats.OnlineCPUs)
	if cpus == 0 {
		cpus = 1
	}
	cpuPct := 0.0
	if sysDelta > 0 && cpuDelta > 0 {
		cpuPct = (cpuDelta / sysDelta) * cpus * 100.0
	}

	// Subtract inactive_file / cache if present (matches `docker stats`)
	cache := raw.MemoryStats.Stats["inactive_file"]
	if cache == 0 {
		cache = raw.MemoryStats.Stats["cache"]
	}
	memUsed := raw.MemoryStats.Usage
	if memUsed > cache {
		memUsed -= cache
	}
	memPct := 0.0
	if raw.MemoryStats.Limit > 0 {
		memPct = (float64(memUsed) / float64(raw.MemoryStats.Limit)) * 100.0
	}

	return ContainerStatSummary{
		ID:         id,
		CPUPercent: cpuPct,
		MemUsage:   memUsed,
		MemLimit:   raw.MemoryStats.Limit,
		MemPercent: memPct,
	}, nil
}

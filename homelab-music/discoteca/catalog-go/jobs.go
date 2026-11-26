package catalog

import (
	"crypto/rand"
	"fmt"
	"math"
	"sync"
	"time"
)

type catalogJob struct {
	ID        string `json:"id"`
	ItemID    any    `json:"itemId"`
	AlbumKey  any    `json:"albumKey"`
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Detail    string `json:"detail"`
	StartedAt string `json:"startedAt"`
	*jobProgress
}

type jobProgress struct {
	ReceivedBytes int64    `json:"receivedBytes"`
	TotalBytes    int64    `json:"totalBytes"`
	Progress      *float64 `json:"progress"`
}

type jobList struct {
	mu       sync.Mutex
	revision uint64
	entries  []*catalogJob
}

func (j *jobList) record(kind, title, itemID, albumKey string) (*catalogJob, catalogJob) {
	var id [4]byte
	_, _ = rand.Read(id[:])
	job := catalogJob{
		ID: fmt.Sprintf("%x", id), Kind: kind, Title: title, Status: "running", Detail: "Iniciando...",
		StartedAt: time.Now().Format("15:04:05"),
	}
	if itemID != "" {
		job.ItemID = itemID
	}
	if albumKey != "" {
		job.AlbumKey = albumKey
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	current := job
	j.entries = append([]*catalogJob{&current}, j.entries...)
	j.entries = j.entries[:min(len(j.entries), 30)]
	j.revision++
	return &current, job
}

func (j *jobList) update(current *catalogJob, status, detail string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if status != "" {
		current.Status = status
	}
	current.Detail = detail
	j.revision++
}

func (j *jobList) progress(current *catalogJob, detail string, received, total int64) {
	next := &jobProgress{ReceivedBytes: received, TotalBytes: total}
	if total > 0 {
		fraction := math.RoundToEven(min(float64(received)/float64(total), 1)*1e4) / 1e4
		next.Progress = &fraction
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	current.jobProgress = next
	if detail != "" {
		current.Detail = detail
	}
	j.revision++
}

func (j *jobList) snapshot() ([]catalogJob, uint64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	copied := make([]catalogJob, 0, len(j.entries))
	for _, job := range j.entries {
		copied = append(copied, *job)
	}
	return copied, j.revision
}

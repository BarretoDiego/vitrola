package catalog

import (
	"crypto/rand"
	"fmt"
	"sync"
	"time"
)

type catalogJob struct {
	ID        string `json:"id"`
	ItemID    any    `json:"itemId"`
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Detail    string `json:"detail"`
	StartedAt string `json:"startedAt"`
}

type jobList struct {
	mu       sync.Mutex
	revision uint64
	entries  []*catalogJob
}

func (j *jobList) record(kind, title, itemID string) (*catalogJob, catalogJob) {
	var id [4]byte
	_, _ = rand.Read(id[:])
	job := catalogJob{
		ID: fmt.Sprintf("%x", id), Kind: kind, Title: title, Status: "running", Detail: "Iniciando...",
		StartedAt: time.Now().Format("15:04:05"),
	}
	if itemID != "" {
		job.ItemID = itemID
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

func (j *jobList) snapshot() ([]catalogJob, uint64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	copied := make([]catalogJob, 0, len(j.entries))
	for _, job := range j.entries {
		copied = append(copied, *job)
	}
	return copied, j.revision
}

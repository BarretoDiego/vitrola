//go:build unix

package catalog

import "syscall"

// openNoFollow impede abrir o arquivo de pareamento por um link simbólico.
const openNoFollow = syscall.O_NOFOLLOW

func diskAt(path string) (diskUsage, error) {
	var stats syscall.Statfs_t
	if err := syscall.Statfs(path, &stats); err != nil {
		return diskUsage{}, err
	}
	block := uint64(stats.Bsize)
	return diskUsage{
		total: uint64(stats.Blocks) * block, free: uint64(stats.Bavail) * block,
		used: uint64(stats.Blocks-stats.Bfree) * block,
	}, nil
}

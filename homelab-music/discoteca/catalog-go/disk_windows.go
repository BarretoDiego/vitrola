//go:build windows

package catalog

import "golang.org/x/sys/windows"

// Windows não tem O_NOFOLLOW; o arquivo de pareamento fica em pasta do próprio usuário.
const openNoFollow = 0

func diskAt(path string) (diskUsage, error) {
	ptr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return diskUsage{}, err
	}
	var free, total, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &free, &total, &totalFree); err != nil {
		return diskUsage{}, err
	}
	return diskUsage{total: total, free: free, used: total - totalFree}, nil
}

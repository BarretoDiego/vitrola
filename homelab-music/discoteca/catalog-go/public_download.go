package catalog

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"time"
)

var nonPublicRanges = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
}

func parsePublicURL(raw string) (*url.URL, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, fmt.Errorf("URL invalida: use apenas http:// ou https://")
	}
	return parsed, nil
}

func publicIPs(ctx context.Context, host string) ([]netip.Addr, error) {
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	for _, addr := range addresses {
		ip := addr.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return nil, fmt.Errorf("Host nao permitido (%s)", ip)
		}
		for _, prefix := range nonPublicRanges {
			if prefix.Contains(ip) {
				return nil, fmt.Errorf("Host nao permitido (%s)", ip)
			}
		}
	}
	return addresses, nil
}

func publicClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.ResponseHeaderTimeout = 90 * time.Second
	dialer := net.Dialer{Timeout: 30 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := publicIPs(ctx, host)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if dialErr == nil {
				return conn, nil
			}
			err = dialErr
		}
		if err == nil {
			err = fmt.Errorf("Host sem endereço: %s", host)
		}
		return nil, err
	}
	return &http.Client{Transport: transport}
}

type progressReader struct {
	io.Reader
	report func(int64)
	size   int64
}

func (p *progressReader) Read(buf []byte) (int, error) {
	n, err := p.Reader.Read(buf)
	p.size += int64(n)
	if n > 0 {
		p.report(p.size)
	}
	return n, err
}

type idleReader struct {
	source  io.Reader
	timeout time.Duration
	cancel  context.CancelFunc
}

func (r *idleReader) Read(buffer []byte) (int, error) {
	timer := time.AfterFunc(r.timeout, r.cancel)
	defer timer.Stop()
	return r.source.Read(buffer)
}

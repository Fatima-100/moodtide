/**
 * SEC-17: Outbound URL validation & SSRF protection helper.
 * Blocks loopback, private RFC1918, link-local / cloud metadata, IPv6 private/ULA,
 * and non-allowlisted destinations. Caps redirects, timeouts, and response sizes.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(ip.slice(7));
  }

  const family = net.isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const inRange = (base, maskBits) => {
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (n & mask) === ((ipv4ToInt(base) ?? 0) & mask);
    };
    return (
      inRange('0.0.0.0', 8) ||
      inRange('10.0.0.0', 8) ||
      inRange('100.64.0.0', 10) ||
      inRange('127.0.0.0', 8) ||
      inRange('169.254.0.0', 16) || // AWS/GCP/Azure link-local metadata
      inRange('172.16.0.0', 12) ||
      inRange('192.168.0.0', 16) ||
      inRange('224.0.0.0', 4) ||
      inRange('240.0.0.0', 4)
    );
  }

  if (family === 6) {
    return (
      ip === '::' ||
      ip === '::1' ||
      ip.startsWith('fc') ||
      ip.startsWith('fd') || // ULA fc00::/7
      ip.startsWith('fe80:') || // link-local fe80::/10
      ip.startsWith('ff')
    );
  }

  return false;
}

export function assertSafeOutboundUrl(rawUrl, { allowedHosts = null, allowHttp = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new Error('Invalid outbound URL');
  }

  const proto = parsed.protocol.toLowerCase();
  if (proto !== 'https:' && !(allowHttp && proto === 'http:')) {
    throw new Error(`Disallowed outbound protocol: ${proto}`);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`Disallowed outbound host: ${host}`);
  }

  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error(`Disallowed private/reserved IP destination: ${host}`);
  }

  if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
    const allowed = allowedHosts.some((entry) => {
      const e = String(entry).toLowerCase();
      return host === e || host.endsWith(`.${e}`);
    });
    if (!allowed) {
      throw new Error(`Outbound host is not on the allowlist: ${host}`);
    }
  }

  return parsed;
}

export async function assertSafeOutboundUrlWithDns(rawUrl, opts = {}) {
  const parsed = assertSafeOutboundUrl(rawUrl, opts);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(host)) {
    const addrs = await dns.lookup(host, { all: true });
    for (const entry of addrs) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error(`Resolved outbound IP is private or reserved: ${host}`);
      }
    }
  }
  return parsed;
}

export async function safeFetch(
  rawUrl,
  { allowedHosts = null, allowHttp = false, timeoutMs = 8000, maxBytes = 2 * 1024 * 1024, maxRedirects = 2, ...init } = {},
) {
  let currentUrl = String(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeOutboundUrlWithDns(currentUrl, { allowedHosts, allowHttp });
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(timeoutMs),
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect without Location header');
      if (hop === maxRedirects) throw new Error('Too many outbound redirects');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    const cl = Number(res.headers.get('content-length') || 0);
    if (Number.isFinite(cl) && cl > maxBytes) {
      throw new Error(`Outbound response exceeds max size (${maxBytes} bytes)`);
    }
    return res;
  }
  throw new Error('Too many outbound redirects');
}

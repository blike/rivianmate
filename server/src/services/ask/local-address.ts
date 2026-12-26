/**
 * Whether an API address is plainly on the user's own network, going by the
 * address alone. A public name that happens to lead home doesn't count: being
 * wrong that way only leaves an option off. The web app uses this too.
 */
export function isLocalAddress(address: string): boolean {
  let host: string;
  try {
    host = new URL(address).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  if (host.startsWith('[')) {
    // Loopback, link-local (fe80::/10) and unique local (fc00::/7).
    return /^\[(::1\]|fe[89ab][0-9a-f]:|f[cd][0-9a-f]{2}:)/.test(host);
  }
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      // Shared address space, as Tailscale gives out.
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  // "nas", "ollama" (a container) or a name only a home network answers to.
  return host !== '' && (!host.includes('.') || /\.(local|lan|internal|home\.arpa)$/.test(host));
}

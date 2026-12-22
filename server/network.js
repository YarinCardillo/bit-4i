import { isIPv6 } from 'node:net';

const GROUPS = 8;
const NETWORK_GROUPS = 4;

/** What one visitor's connection counts as in a limit: an IPv4 address, or the first 64 bits of an IPv6 one, whose holder can change the rest at will. */
export function networkOf(ip) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || !isIPv6(ip)) return v4 ?? ip;
  const [head, tail] = ip.split('%')[0].split('::').map(part => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, GROUPS - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, NETWORK_GROUPS).map(group => parseInt(group, 16).toString(16)).join(':');
}

/** The visitor's address: the last one the trusted proxy wrote, or the socket's own. */
export const clientIp = (req, isTrustingProxy) => isTrustingProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress || '';

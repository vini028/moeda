import { Inject, Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type DnsLookup = (hostname: string) => Promise<ResolvedAddress[]>;

/** Token so tests can replace DNS resolution with a deterministic double. */
export const DNS_LOOKUP = Symbol('DNS_LOOKUP');

export const systemDnsLookup: DnsLookup = (hostname) =>
  lookup(hostname, { all: true });

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

/**
 * Rejects webhook URLs that resolve to private, loopback, link-local or
 * otherwise reserved addresses. Resolution happens both at subscription time
 * and again right before every delivery. The outbound transport also pins the
 * validated address at connect time (see `createPinnedLookup`), so a DNS
 * record cannot be swapped between validation and connection (DNS rebinding).
 */
@Injectable()
export class WebhookUrlValidator {
  constructor(@Inject(DNS_LOOKUP) private readonly lookup: DnsLookup) {}

  async validate(rawUrl: string): Promise<URL> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new SsrfBlockedError('URL de webhook inválida');
    }

    const allowInsecure = process.env.WEBHOOKS_ALLOW_INSECURE === 'true';
    if (
      url.protocol !== 'https:' &&
      !(allowInsecure && url.protocol === 'http:')
    ) {
      throw new SsrfBlockedError(
        'Webhook deve usar https (http apenas com WEBHOOKS_ALLOW_INSECURE=true)',
      );
    }
    if (url.username || url.password) {
      throw new SsrfBlockedError('URL de webhook não pode conter credenciais');
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      throw new SsrfBlockedError(
        'Webhook não pode apontar para um host interno',
      );
    }

    const literalFamily = isIP(hostname);
    if (literalFamily !== 0) {
      if (isPrivateAddress(hostname)) {
        throw new SsrfBlockedError(
          'Webhook não pode apontar para um endereço privado',
        );
      }
      return url;
    }

    let addresses: ResolvedAddress[];
    try {
      addresses = await this.lookup(hostname);
    } catch {
      throw new SsrfBlockedError('Não foi possível resolver o host do webhook');
    }
    if (addresses.length === 0) {
      throw new SsrfBlockedError('Não foi possível resolver o host do webhook');
    }
    if (addresses.some((entry) => isPrivateAddress(entry.address))) {
      throw new SsrfBlockedError(
        'Webhook não pode apontar para um endereço privado',
      );
    }

    return url;
  }
}

const PRIVATE_IPV4_RANGES: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/** IPv6 reserved ranges expressed as (network groups, prefix length). */
const PRIVATE_IPV6_RANGES: Array<[number[], number]> = [
  [[0xfc00, 0, 0, 0, 0, 0, 0, 0], 7], // fc00::/7 unique local
  [[0xfe80, 0, 0, 0, 0, 0, 0, 0], 10], // fe80::/10 link-local
  [[0xfec0, 0, 0, 0, 0, 0, 0, 0], 10], // fec0::/10 site-local (deprecated)
  [[0x0064, 0xff9b, 0, 0, 0, 0, 0, 0], 96], // 64:ff9b::/96 NAT64
  [[0x2001, 0x0db8, 0, 0, 0, 0, 0, 0], 32], // 2001:db8::/32 documentation
];

function ipv4ToInt(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = value * 256 + octet;
  }
  return value;
}

function inIpv4Range(
  address: string,
  network: string,
  prefix: number,
): boolean {
  const value = ipv4ToInt(address);
  const base = ipv4ToInt(network);
  if (value === null || base === null) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (base & mask);
}

/** Expands an IPv6 literal (including dotted-quad and hex IPv4 forms) to 8 groups. */
function expandIpv6(address: string): number[] | null {
  let addr = address.toLowerCase();
  const zone = addr.indexOf('%');
  if (zone !== -1) {
    addr = addr.slice(0, zone);
  }

  let v4Groups: number[] | null = null;
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':');
    if (lastColon === -1) {
      return null;
    }
    const v4 = ipv4ToInt(addr.slice(lastColon + 1));
    if (v4 === null) {
      return null;
    }
    v4Groups = [(v4 >>> 16) & 0xffff, v4 & 0xffff];
    addr = addr.slice(0, lastColon);
  }

  const parseGroups = (part: string): number[] | null => {
    if (part === '') {
      return [];
    }
    const out: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) {
        return null;
      }
      out.push(parseInt(group, 16));
    }
    return out;
  };

  const halves = addr.split('::');
  if (halves.length > 2) {
    return null;
  }

  let head: number[];
  let tail: number[];
  if (halves.length === 2) {
    const parsedHead = parseGroups(halves[0]);
    const parsedTail = parseGroups(halves[1]);
    if (!parsedHead || !parsedTail) {
      return null;
    }
    head = parsedHead;
    tail = parsedTail;
  } else {
    const parsed = parseGroups(addr);
    if (!parsed) {
      return null;
    }
    head = parsed;
    tail = [];
  }

  // A dotted-quad belongs to the low-order 32 bits (the tail).
  if (v4Groups) {
    tail = [...tail, ...v4Groups];
  }

  const explicit = head.length + tail.length;
  if (explicit > 8) {
    return null;
  }
  const fill = Array.from({ length: 8 - explicit }, () => 0);
  return [...head, ...fill, ...tail];
}

function ipv6MatchesPrefix(
  groups: number[],
  network: number[],
  prefix: number,
): boolean {
  let bits = prefix;
  for (let i = 0; i < 8 && bits > 0; i++) {
    const take = Math.min(16, bits);
    const mask = take === 16 ? 0xffff : (0xffff << (16 - take)) & 0xffff;
    if ((groups[i] & mask) !== (network[i] & mask)) {
      return false;
    }
    bits -= take;
  }
  return true;
}

/** True for loopback/private/link-local/reserved addresses (v4 and v6). */
export function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase();

  if (isIP(normalized) === 4) {
    return PRIVATE_IPV4_RANGES.some(([network, prefix]) =>
      inIpv4Range(normalized, network, prefix),
    );
  }

  if (isIP(normalized) === 6) {
    const groups = expandIpv6(normalized);
    if (!groups) {
      return true;
    }

    // :: and ::1 (unspecified/loopback).
    if (groups.every((group) => group === 0)) {
      return true;
    }
    if (ipv6MatchesPrefix(groups, [0, 0, 0, 0, 0, 0, 0, 1], 128)) {
      return true;
    }

    // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d)
    // forms: evaluate the embedded IPv4 address.
    const mapped =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0);
    if (mapped) {
      const v4 = ((groups[6] << 16) >>> 0) + groups[7];
      const dotted = [
        (v4 >>> 24) & 0xff,
        (v4 >>> 16) & 0xff,
        (v4 >>> 8) & 0xff,
        v4 & 0xff,
      ].join('.');
      return isPrivateAddress(dotted);
    }

    return PRIVATE_IPV6_RANGES.some(([network, prefix]) =>
      ipv6MatchesPrefix(groups, network, prefix),
    );
  }

  // Anything that is not a valid IP must never be treated as public.
  return true;
}

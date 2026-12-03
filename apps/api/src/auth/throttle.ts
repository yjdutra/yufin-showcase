import { isIPv4, isIPv6 } from 'node:net';

/**
 * Anti-força-bruta do login, em memória (ADR 0010; um processo só). Reiniciar o serviço zera tudo.
 *
 * Por IP (chave normalizada por `throttleKeyFor`: IPv4 inteiro, IPv6 agrupado em /64): a partir de
 * 5 falhas seguidas, bloqueio de 60 s × 2^(falhas − 5), teto de 15 min. Sucesso zera a chave. Chave
 * sem falha há 24 h é esquecida. Sem disjuntor global nem lockdown (revisão 2026-09-30 do ADR 0010:
 * podiam trancar o próprio Yuri); o `@fastify/rate-limit` de 10/min por IP segue na rota.
 *
 * O relógio é injetável (testes com relógio falso).
 */

export const THROTTLE_FREE_FAILURES = 4;
export const THROTTLE_BASE_BLOCK_MS = 60_000;
export const THROTTLE_MAX_BLOCK_MS = 15 * 60_000;
const FORGET_AFTER_MS = 24 * 60 * 60_000;
/** Teto de chaves lembradas (memória limitada mesmo sob varredura de IPs). */
const MAX_TRACKED_IPS = 10_000;

export type ThrottleState = { blocked: false } | { blocked: true; retryAfterSeconds: number };

interface IpEntry {
  failures: number;
  blockedUntil: number;
  lastFailureAt: number;
}

/** Duração do bloqueio após `failures` falhas seguidas (0 = sem bloqueio). Pura. */
export function blockDurationMs(failures: number): number {
  if (failures <= THROTTLE_FREE_FAILURES) return 0;
  const exponent = failures - THROTTLE_FREE_FAILURES - 1;
  // 2^exponent cresce rápido: limita antes de multiplicar.
  if (exponent >= 10) return THROTTLE_MAX_BLOCK_MS;
  return Math.min(THROTTLE_BASE_BLOCK_MS * 2 ** exponent, THROTTLE_MAX_BLOCK_MS);
}

/**
 * Chave do throttle por IP, como o `@fastify/rate-limit` agrupa: IPv4 inteiro; IPv4 mapeado em
 * IPv6 (`::ffff:a.b.c.d`) vira o IPv4; demais IPv6 agrupados pelo prefixo /64 (`a:b:c:d::/64`), pois
 * um único cliente costuma controlar o /64 inteiro. Zona (`%eth0`) é descartada. Entrada que não é
 * IP (não deveria acontecer: vem de `req.ip`) vira chave literal em minúsculas. Pura.
 */
export function throttleKeyFor(ip: string): string {
  if (isIPv4(ip)) return ip;
  const bare = ip.split('%', 1)[0] as string;
  if (!isIPv6(bare)) return ip.toLowerCase();
  const groups = expandIPv6(bare);
  const isMapped4 = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (isMapped4) {
    const hi = groups[6] as number;
    const lo = groups[7] as number;
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/** Os 8 grupos de 16 bits de um IPv6 já validado por `isIPv6` (sem zona). */
function expandIPv6(ip: string): number[] {
  const parse = (part: string): number[] => {
    if (part === '') return [];
    const out: number[] = [];
    for (const piece of part.split(':')) {
      if (piece.includes('.')) {
        const [a, b, c, d] = piece.split('.').map(Number) as [number, number, number, number];
        out.push((a << 8) | b, (c << 8) | d);
      } else {
        out.push(Number.parseInt(piece, 16));
      }
    }
    return out;
  };
  const gap = ip.indexOf('::');
  if (gap === -1) return parse(ip);
  const head = parse(ip.slice(0, gap));
  const tail = parse(ip.slice(gap + 2));
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

export class LoginThrottle {
  private readonly ips = new Map<string, IpEntry>();
  private readonly now: () => number;

  constructor(clock: () => Date = () => new Date()) {
    this.now = () => clock().getTime();
  }

  /** Estado antes de tentar (não conta tentativa). `ip` cru: a chave é normalizada aqui. */
  check(ip: string): ThrottleState {
    const entry = this.ips.get(throttleKeyFor(ip));
    const now = this.now();
    if (entry !== undefined && entry.blockedUntil > now) {
      return { blocked: true, retryAfterSeconds: seconds(entry.blockedUntil - now) };
    }
    return { blocked: false };
  }

  /** Registra uma falha de credencial do IP (cru). */
  fail(ip: string): void {
    const now = this.now();
    const key = throttleKeyFor(ip);
    const prev = this.ips.get(key);
    const failures =
      prev !== undefined && now - prev.lastFailureAt < FORGET_AFTER_MS ? prev.failures + 1 : 1;
    const block = blockDurationMs(failures);
    // Reinsere para manter a ordem do Map = ordem da última falha (despejo do mais antigo).
    this.ips.delete(key);
    this.ips.set(key, { failures, blockedUntil: block > 0 ? now + block : 0, lastFailureAt: now });
    this.evict(now);
  }

  /** Login ok: zera a chave do IP. */
  succeed(ip: string): void {
    this.ips.delete(throttleKeyFor(ip));
  }

  private evict(now: number): void {
    if (this.ips.size <= MAX_TRACKED_IPS) return;
    for (const [key, entry] of this.ips) {
      if (this.ips.size <= MAX_TRACKED_IPS) break;
      if (entry.blockedUntil <= now) this.ips.delete(key);
    }
    // Ainda acima do teto (todos bloqueados): despeja os mais antigos.
    for (const key of this.ips.keys()) {
      if (this.ips.size <= MAX_TRACKED_IPS) break;
      this.ips.delete(key);
    }
  }
}

function seconds(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

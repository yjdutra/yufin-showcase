import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Hash de senha argon2id no formato PHC (ADR 0010), com o `crypto.argon2` nativo do Node (≥ 24.7).
 * Validado no Node 24.21 contra o vetor do argon2 de referência. Fallback, se um dia for preciso:
 * `@node-rs/argon2`, mesmo formato PHC.
 */

/** Mínimos aceitos na configuração (OWASP: m=19 MiB, t=2). */
export const PHC_MIN_MEMORY_KIB = 19_456;
export const PHC_MIN_PASSES = 2;

/** Parâmetros usados pelo `auth:setup` (64 MiB, 3 passes, 1 lane): ~180 ms por verificação. */
export const DEFAULT_ARGON2_PARAMS = { memoryKiB: 65_536, passes: 3, parallelism: 1 } as const;

const SALT_BYTES = 16;
const TAG_BYTES = 32;

export interface PhcHash {
  memoryKiB: number;
  passes: number;
  parallelism: number;
  salt: Buffer;
  hash: Buffer;
}

// PHC estrito: só argon2id v=19, parâmetros na ordem m,t,p, base64 sem padding.
const PHC =
  /^\$argon2id\$v=19\$m=(\d{1,8}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** Decodifica um PHC argon2id. `null` se o formato, os mínimos ou os tamanhos não baterem. */
export function parsePhc(value: string): PhcHash | null {
  const m = PHC.exec(value);
  if (m === null) return null;
  const memoryKiB = Number(m[1]);
  const passes = Number(m[2]);
  const parallelism = Number(m[3]);
  const saltB64 = m[4] as string;
  const hashB64 = m[5] as string;
  // base64 sem padding: comprimento % 4 nunca é 1; o reencode precisa bater (rejeita bits soltos).
  const salt = decodeB64(saltB64);
  const hash = decodeB64(hashB64);
  if (salt === null || hash === null) return null;
  if (memoryKiB < PHC_MIN_MEMORY_KIB || memoryKiB > 4_194_304) return null;
  if (passes < PHC_MIN_PASSES || passes > 100) return null;
  if (parallelism < 1 || parallelism > 16) return null;
  if (memoryKiB < 8 * parallelism) return null;
  if (salt.length < 8 || salt.length > 64) return null;
  if (hash.length < 16 || hash.length > 64) return null;
  return { memoryKiB, passes, parallelism, salt, hash };
}

/** Codifica no PHC padrão (`$argon2id$v=19$m=…,t=…,p=…$salt$hash`, base64 sem padding). */
export function encodePhc(phc: PhcHash): string {
  return `$argon2id$v=19$m=${phc.memoryKiB},t=${phc.passes},p=${phc.parallelism}$${encodeB64(phc.salt)}$${encodeB64(phc.hash)}`;
}

/** Gera o PHC de uma senha (usado pelo `auth:setup`). */
export async function hashPassword(
  password: string,
  params: { memoryKiB: number; passes: number; parallelism: number } = DEFAULT_ARGON2_PARAMS,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, { ...params, salt, tagLength: TAG_BYTES });
  return encodePhc({ ...params, salt, hash });
}

/** Compara em tempo constante (o argon2 roda sempre, com os parâmetros do hash guardado). */
export async function verifyPassword(password: string, phc: PhcHash): Promise<boolean> {
  const candidate = await derive(password, {
    memoryKiB: phc.memoryKiB,
    passes: phc.passes,
    parallelism: phc.parallelism,
    salt: phc.salt,
    tagLength: phc.hash.length,
  });
  return candidate.length === phc.hash.length && timingSafeEqual(candidate, phc.hash);
}

function derive(
  password: string,
  p: { memoryKiB: number; passes: number; parallelism: number; salt: Buffer; tagLength: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: p.salt,
        parallelism: p.parallelism,
        tagLength: p.tagLength,
        memory: p.memoryKiB,
        passes: p.passes,
      },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

function encodeB64(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/, '');
}

function decodeB64(value: string): Buffer | null {
  if (value.length % 4 === 1) return null;
  const buf = Buffer.from(value, 'base64');
  return encodeB64(buf) === value ? buf : null;
}

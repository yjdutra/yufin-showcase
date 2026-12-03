/**
 * CSRF do `/api` (ADR 0010), além do `SameSite=Strict`:
 * - mutação (POST/PUT/PATCH/DELETE) vinda da rede exige `Origin` igual a `PUBLIC_ORIGIN`; sem
 *   `PUBLIC_ORIGIN` (dev), o host do `Origin` precisa ser igual ao `Host`. Falha → 403;
 * - mutação com corpo só em `application/json`. Falha → 415.
 * Funções puras; o auth-gate decide quando aplicar (inject é isento da checagem de Origin).
 */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isMutatingMethod(method: string): boolean {
  return MUTATING.has(method.toUpperCase());
}

/** `Origin` aceito? `undefined`, `null` (string) ou malformado → não. */
export function isOriginAllowed(
  origin: string | undefined,
  host: string | undefined,
  publicOrigin: string | undefined,
): boolean {
  if (origin === undefined || origin === '' || origin === 'null') return false;
  if (publicOrigin !== undefined) return origin === publicOrigin;
  if (host === undefined || host === '') return false;
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    return url.host === host.toLowerCase();
  } catch {
    return false;
  }
}

/** Requisição traz corpo? (`Content-Length` > 0 ou `Transfer-Encoding`). */
export function hasRequestBody(headers: {
  'content-length'?: string | undefined;
  'transfer-encoding'?: string | undefined;
}): boolean {
  if (headers['transfer-encoding'] !== undefined) return true;
  const length = Number(headers['content-length'] ?? '0');
  return Number.isFinite(length) && length > 0;
}

/** `Content-Type` é JSON (`application/json`, com ou sem parâmetros como `charset`)? */
export function isJsonContentType(contentType: string | undefined): boolean {
  if (contentType === undefined) return false;
  const media = contentType.split(';', 1)[0]?.trim().toLowerCase();
  return media === 'application/json';
}

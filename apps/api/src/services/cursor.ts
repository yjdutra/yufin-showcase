import { ApiError } from '@yufin/contracts';
import { ErrorCode } from '../http/error-handler.ts';

/**
 * Cursor opaco de paginação: base64url de um array JSON de strings (a chave de ordenação da última
 * linha da página). Cursor adulterado → 400 `BAD_REQUEST`, nunca erro de SQL.
 */
export function encodeCursor(parts: readonly string[]): string {
  return Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string, size: number): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== size ||
    !parsed.every((p) => typeof p === 'string' && p.length <= 100)
  ) {
    throw invalidCursor();
  }
  return parsed as string[];
}

function invalidCursor(): ApiError {
  return new ApiError(400, ErrorCode.BAD_REQUEST, 'Cursor inválido.');
}

/** Escapa `%`, `_` e `\` para uso em LIKE/ILIKE (com o escape padrão `\`). */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

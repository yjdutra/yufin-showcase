/**
 * Normalização de texto que pode ter vindo de terceiros (extratos, PIX, estabelecimentos) antes de
 * aparecer numa saída do MCP. Nunca interpole o resultado em prosa, descrição de tool ou prompt:
 * ele continua sendo dado, só fica seguro para exibir.
 *
 * - NFC;
 * - quebras de linha, tabs e separadores viram espaço e espaços repetidos colapsam;
 * - remove caracteres de controle (Cc) e de formatação (Cf: zero-width, marcas bidi, BOM);
 * - corta em `maxChars` pontos de código (padrão 200), terminando em `…`.
 */
export const UNTRUSTED_TEXT_MAX_CHARS = 200;

const LINE_BREAKS = /[\r\n\t\v\f\p{Zl}\p{Zp}]+/gu;
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const SPACES = /\s+/gu;

export function sanitizeUntrustedText(
  value: string,
  maxChars: number = UNTRUSTED_TEXT_MAX_CHARS,
): string {
  const clean = value
    .normalize('NFC')
    .replace(LINE_BREAKS, ' ')
    .replace(INVISIBLE, '')
    .replace(SPACES, ' ')
    .trim();
  const codePoints = Array.from(clean);
  if (codePoints.length <= maxChars) return clean;
  return `${codePoints.slice(0, Math.max(0, maxChars - 1)).join('')}…`;
}

const CONTROL_EXCEPT_NEWLINE = /[\p{Cc}\p{Cf}]/gu;
const LINE_SEPARATORS = /\r\n?|[\v\f\p{Zl}\p{Zp}]/gu;
const INLINE_SPACES = /[^\S\n]+/gu;
const EXTRA_BLANK_LINES = /\n{3,}/g;

/**
 * Como `sanitizeUntrustedText`, mas preserva quebras de linha simples (`\n`; no máximo uma linha
 * em branco seguida). Para texto de várias linhas gravado pelo próprio Claude (resumo e notas do
 * plano), que precisa sobreviver ao ciclo get → update sem perder a formatação.
 */
export function sanitizeMultilineText(value: string, maxChars: number): string {
  const clean = value
    .normalize('NFC')
    .replace(LINE_SEPARATORS, '\n')
    .replace(/\t/g, ' ')
    .replace(CONTROL_EXCEPT_NEWLINE, (ch) => (ch === '\n' ? ch : ''))
    .replace(INLINE_SPACES, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(EXTRA_BLANK_LINES, '\n\n')
    .trim();
  const codePoints = Array.from(clean);
  if (codePoints.length <= maxChars) return clean;
  return `${codePoints.slice(0, Math.max(0, maxChars - 1)).join('')}…`;
}

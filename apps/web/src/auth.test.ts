import { describe, expect, it } from 'vitest';
import { safeRedirect } from './auth.ts';

// G1-B1 da Etapa 02: `safeRedirect` não pode devolver nada que o navegador leia como outra origem,
// nem depois da normalização de dot-segments nem depois de decodificar o caminho.
describe('safeRedirect', () => {
  it.each([
    ['/x/..//evil.example'],
    ['/.//evil'],
    ['/./..//evil'],
    ['/%2F%2Fevil'],
    ['/%2f%2fevil'],
    ['/%5Cevil'],
    ['/%2F%5Cevil'],
    ['/\\evil'],
    ['/\\\\evil'],
    ['//evil.example'],
    ['https://evil.example/'],
    ['javascript:alert(1)'],
    ['evil'],
    ['/\tevil'],
    ['/%00'],
    ['/%E0%A4%A'],
    ['/login'],
    ['/login?redirect=/x'],
    ['/LOGIN'],
    ['/%6Cogin'],
    ['/x/../login'],
    ['/api'],
    ['/api/status'],
    ['/%61pi/status'],
    ['/mcp'],
    [''],
    [undefined],
    [42],
    [`/${'a'.repeat(600)}`],
  ])('%j vira /', (value) => {
    expect(safeRedirect(value)).toBe('/');
  });

  it.each([
    ['/', '/'],
    ['/?via=atalho', '/?via=atalho'],
    ['/faturas/2026-09?cartao=1#topo', '/faturas/2026-09?cartao=1#topo'],
    ['/a/./b/../c', '/a/c'],
    ['/apiario', '/apiario'],
    ['/loginho', '/loginho'],
  ])('%j é preservado como %j', (value, expected) => {
    expect(safeRedirect(value)).toBe(expected);
  });
});

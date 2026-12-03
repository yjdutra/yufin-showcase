import { defineConfig } from 'vitest/config';

// Testes da API: PGlite em processo. No fechamento (`test:etapa`/`test:full`) eles rodam ao mesmo
// tempo que o e2e (2 APIs + Chromium) e os outros pacotes; com a máquina carregada, migrar o banco
// modelo e importar as fixtures num `beforeAll` passa dos 10 s padrão do Vitest. Folga só no tempo.
export default defineConfig({
  test: {
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});

import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Dev na LAN: só o Vite fica exposto (0.0.0.0:5173). A API fica em 127.0.0.1:3000 e recebe
// apenas `/api/*` por proxy. `/mcp` nunca passa pelo Vite: o Claude Code fala direto com a API.
//
// Endurecimento (achados A1/A2 da Etapa 01, docs/seguranca/modelo-de-ameacas.md):
// - A1: num monorepo pnpm o `fs.allow` padrão é a raiz do workspace, e o `/@fs/` servia na LAN
//   arquivos ignorados pelo git (`.claude/settings.local.json`, `.data/`, `docs/`). O allow fica
//   restrito a apps/web, packages/contracts e ao virtual store do pnpm; o deny repete o padrão
//   do Vite (definir `fs.deny` substitui o default) e acrescenta `.claude`, `.data` e `amostras`.
// - A2: o proxy encaminhava `/api/../mcp` e `/api/%2e%2e/mcp`, que chegavam normalizados ao
//   `/mcp` com o Host reescrito. Agora só vai para a API o caminho que, decodificado e
//   normalizado, continua sob `/api/` e não tem dot-segment; o resto responde 404 sem encaminhar.
//
// Etapa 02 (CSRF, ADR 0010): o proxy preserva o `Host` do navegador (`changeOrigin: false`). Em dev
// a API confere `new URL(Origin).host === Host` nas mutações; reescrever o Host para 127.0.0.1:3000
// faria todo POST vindo da LAN ser recusado (e esconderia um Origin forjado).

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url));
const webRoot = fileURLToPath(new URL('./', import.meta.url));

const fsAllow = [
  webRoot,
  `${workspaceRoot}packages/contracts`,
  // Os pacotes resolvem (realpath) para o virtual store do pnpm na raiz.
  `${workspaceRoot}node_modules/.pnpm`,
];

const fsDeny = [
  // Default do Vite 8 (definir `fs.deny` substitui esta lista).
  '.env',
  '.env.*',
  '*.{crt,pem,key,p12,pfx,cer,der}',
  '.npmrc',
  '.yarnrc.yml',
  '**/.git/**',
  // Específicos do YuFin: tokens, banco de dev e extratos reais.
  '**/.claude/**',
  '**/.data/**',
  '**/amostras/**',
  // A5: symlinks do pnpm para pacotes internos (Vite confere o caminho da URL, não o realpath).
  // O contracts continua servido pelo realpath em packages/contracts (fs.allow).
  '**/node_modules/@yufin/**',
];

const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/i;

const DOT_SEGMENT = /(^|\/)\.{1,2}(\/|$)/;

/** Aceita só caminhos que, em qualquer nível de decodificação, ficam sob `/api/` sem `..`/`.`. */
function isForwardableApiPath(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  let path = rawUrl.split('?')[0] ?? '';
  for (let i = 0; i < 4; i++) {
    if (path.includes('\\') || DOT_SEGMENT.test(path)) return false;
    if (!path.startsWith('/api/')) return false;
    if (!new URL(path, 'http://x').pathname.startsWith('/api/')) return false;
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return false;
    }
    if (decoded === path) return true;
    path = decoded;
  }
  // Codificação aninhada demais: não há motivo legítimo para isso.
  return false;
}

const apiProxy: Record<string, ProxyOptions> = {
  '^/api/': {
    target: 'http://127.0.0.1:3000',
    changeOrigin: false,
    // `false` faz o Vite responder 404 sem encaminhar.
    bypass: (req) => (isForwardableApiPath(req.url) ? undefined : false),
  },
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'YuFin',
        short_name: 'YuFin',
        description: 'Gestão financeira pessoal',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#0E1217',
        background_color: '#0E1217',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        // O fallback de navegação da SPA nunca pode engolir rotas da API ou do MCP.
        navigateFallbackDenylist: [/^\/api/, /^\/mcp/],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
    fs: { strict: true, allow: fsAllow, deny: fsDeny },
  },
  // O preview serve só o `dist` (sem `/@fs/`), mas usa o mesmo proxy endurecido.
  preview: { host: true, port: 4173, strictPort: true, proxy: apiProxy },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // CSP `font-src 'self'`: fonte nunca vira data: URI (o resto segue o limite padrão de 4 KiB).
    assetsInlineLimit: (filePath) => (FONT_FILE.test(filePath) ? false : undefined),
  },
});

import { z } from 'zod';

// Importado primeiro em `main.tsx` (efeito colateral, antes de qualquer schema existir). O Zod 4
// decide o JIT ao CONSTRUIR cada `z.object` (`allowsEval` testa `new Function('')`); a CSP da API
// sem `unsafe-eval` barra a sonda e o navegador emite `securitypolicyviolation`. Sem JIT, sem sonda.
z.config({ jitless: true });

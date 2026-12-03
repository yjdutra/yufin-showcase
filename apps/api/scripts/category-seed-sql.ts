// Gera o SQL do seed da taxonomia de categorias a partir do domínio (`CATEGORY_TAXONOMY`).
// Usado para escrever o trecho de seed da migration 0006_categories (os ids gerados ficam fixos
// na migration). Uma taxonomia nova no futuro = migration nova, gerada com este script e um diff.
//
//   node apps/api/scripts/category-seed-sql.ts <op_id>
//
// Sem argumento, gera também o id da operação de sistema.
import { CATEGORY_ICONS } from '@yufin/contracts';
import { CATEGORY_TAXONOMY } from '@yufin/domain';
import { v7 } from 'uuid';

const opId = process.argv[2] ?? v7();
const q = (s: string | null) => (s === null ? 'NULL' : `'${s.replaceAll("'", "''")}'`);
const icons = new Set<string>(CATEGORY_ICONS);

const ids = new Map<string, string>();
for (const c of CATEGORY_TAXONOMY) ids.set(c.key, v7());

const rows = CATEGORY_TAXONOMY.map((c) => {
  if (!icons.has(c.icon)) throw new Error(`ícone fora da lista dos contratos: ${c.icon}`);
  const parent = c.parentKey === null ? null : (ids.get(c.parentKey) ?? null);
  return `\t(${q(ids.get(c.key) ?? null)}, ${q(parent)}, ${q(c.key)}, ${q(c.name)}, ${q(c.kind)}, ${q(c.systemKey)}, ${q(c.color)}, ${q(c.icon)}, ${c.isEssential}, ${c.sortOrder})`;
});

console.log(`INSERT INTO "operations" ("id", "channel", "actor", "action") VALUES ('${opId}', 'system', 'migration', 'categories.seed');
--> statement-breakpoint
SELECT set_config('yufin.op_id', '${opId}', true);
--> statement-breakpoint
INSERT INTO "categories" ("id", "parent_id", "key", "name", "kind", "system_key", "color", "icon", "is_essential", "sort_order") VALUES
${rows.join(',\n')};
--> statement-breakpoint
SELECT set_config('yufin.op_id', '', true);`);

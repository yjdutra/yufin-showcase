import { defineConfig } from 'drizzle-kit';

// Só geração de SQL (`drizzle-kit generate`). As migrations são aplicadas pelo migrator
// programático (`src/db/migrate.ts`), em pg e PGlite.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});

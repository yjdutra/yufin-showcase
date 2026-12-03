-- Sincronização com o MeuPluggy (Etapa 05; ADR 0017). Reversível. Down (manual, nesta ordem; perde
-- o vínculo com o Pluggy, os lotes e snapshots "pluggy"):
--   DROP INDEX "transactions_account_external_unique";
--   ALTER TABLE "transactions" DROP CONSTRAINT "transactions_external_source_check";
--   ALTER TABLE "transactions" DROP CONSTRAINT "transactions_external_consistency_check";
--   ALTER TABLE "transactions" DROP CONSTRAINT "transactions_external_id_len_check";
--   ALTER TABLE "transactions" DROP COLUMN "external_source";
--   ALTER TABLE "transactions" DROP COLUMN "external_id";
--   (apagar antes os snapshots source = 'pluggy' e os lotes format = 'pluggy', com o dono das
--   migrations e o trigger de auditoria desligado; depois recriar os CHECKs da 0005)
-- Sem tabela nova: transactions, import_batches e balance_snapshots já estão na auditoria.
ALTER TABLE "balance_snapshots" DROP CONSTRAINT "balance_snapshots_source_check";--> statement-breakpoint
ALTER TABLE "import_batches" DROP CONSTRAINT "import_batches_format_check";--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "external_source" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "external_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_account_external_unique" ON "transactions" USING btree ("account_id","external_source","external_id") WHERE "transactions"."external_id" is not null;--> statement-breakpoint
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_source_check" CHECK ("balance_snapshots"."source" in ('ofx_ledgerbal', 'manual', 'pluggy'));--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_format_check" CHECK ("import_batches"."format" in ('nubank_card_csv', 'nubank_account_csv', 'ofx', 'pluggy'));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_external_source_check" CHECK ("transactions"."external_source" in ('pluggy'));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_external_consistency_check" CHECK (("transactions"."external_source" is null) = ("transactions"."external_id" is null));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_external_id_len_check" CHECK (char_length("transactions"."external_id") <= 200);
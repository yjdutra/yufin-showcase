-- Livro-razão (ADRs 0012 e 0013). Reversível. Down (manual, nesta ordem):
--   DROP TABLE "balance_snapshots"; DROP TABLE "transactions"; DROP TABLE "import_batches";
--   DROP TABLE "invoices"; DROP TABLE "accounts";
-- (os triggers audit_row/audit_truncate caem junto com as tabelas; o audit_log fica).
-- Toda tabela de negócio termina anexada à auditoria por trigger (ADR 0006) e entra em
-- UNDOABLE_TABLES (apps/api/src/services/undo.ts; ADR 0014).
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"institution" text DEFAULT 'nubank' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"cycle_strategy" text,
	"cycle_days" integer,
	"due_day" integer,
	"credit_limit_cents" bigint,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "accounts_kind_check" CHECK ("accounts"."kind" in ('checking', 'credit_card')),
	CONSTRAINT "accounts_cycle_strategy_check" CHECK ("accounts"."cycle_strategy" in ('calendarMonth', 'dueMinusDays')),
	CONSTRAINT "accounts_due_day_check" CHECK ("accounts"."due_day" between 1 and 28),
	CONSTRAINT "accounts_cycle_days_check" CHECK ("accounts"."cycle_days" between 1 and 20),
	CONSTRAINT "accounts_credit_limit_check" CHECK ("accounts"."credit_limit_cents" >= 0),
	CONSTRAINT "accounts_card_fields_check" CHECK ("accounts"."kind" = 'credit_card' or ("accounts"."cycle_strategy" is null and "accounts"."cycle_days" is null and "accounts"."due_day" is null and "accounts"."credit_limit_cents" is null)),
	CONSTRAINT "accounts_name_len_check" CHECK (char_length("accounts"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "balance_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"balance_cents" bigint NOT NULL,
	"source" text NOT NULL,
	"import_batch_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "balance_snapshots_account_date_source_unique" UNIQUE("account_id","as_of","source"),
	CONSTRAINT "balance_snapshots_source_check" CHECK ("balance_snapshots"."source" in ('ofx_ledgerbal', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"invoice_id" uuid,
	"file_name" text NOT NULL,
	"format" text NOT NULL,
	"content_sha256" text NOT NULL,
	"entries" integer NOT NULL,
	"sum_cents" bigint NOT NULL,
	"first_date" date,
	"last_date" date,
	"counts" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "import_batches_format_check" CHECK ("import_batches"."format" in ('nubank_card_csv', 'nubank_account_csv', 'ofx'))
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "invoices_account_due_unique" UNIQUE("account_id","due_date"),
	CONSTRAINT "invoices_period_check" CHECK ("invoices"."period_start" <= "invoices"."period_end")
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"invoice_id" uuid,
	"import_batch_id" uuid,
	"date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"description_raw" text NOT NULL,
	"description_norm" text NOT NULL,
	"kind" text DEFAULT 'regular' NOT NULL,
	"transfer_id" uuid,
	"line_class" text,
	"installment_number" integer,
	"installment_count" integer,
	"related_transaction_id" uuid,
	"idempotency_key" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_reason" text,
	CONSTRAINT "transactions_account_key_unique" UNIQUE("account_id","idempotency_key"),
	CONSTRAINT "transactions_kind_check" CHECK ("transactions"."kind" in ('regular', 'transfer', 'debt_movement')),
	CONSTRAINT "transactions_deleted_reason_check" CHECK ("transactions"."deleted_reason" in ('user', 'import_replaced', 'undo')),
	CONSTRAINT "transactions_deleted_consistency_check" CHECK (("transactions"."deleted_at" is null) = ("transactions"."deleted_reason" is null)),
	CONSTRAINT "transactions_transfer_kind_check" CHECK ("transactions"."transfer_id" is null or "transactions"."kind" = 'transfer'),
	CONSTRAINT "transactions_installment_check" CHECK (("transactions"."installment_number" is null and "transactions"."installment_count" is null) or ("transactions"."installment_number" between 1 and "transactions"."installment_count")),
	CONSTRAINT "transactions_notes_len_check" CHECK (char_length("transactions"."notes") <= 500)
);
--> statement-breakpoint
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_operation_id_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."operations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_related_transaction_id_transactions_id_fk" FOREIGN KEY ("related_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_primary_per_kind_idx" ON "accounts" USING btree ("kind") WHERE "accounts"."is_primary" and "accounts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "import_batches_created_idx" ON "import_batches" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "import_batches_account_idx" ON "import_batches" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "transactions_account_date_idx" ON "transactions" USING btree ("account_id","date","id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transactions_date_idx" ON "transactions" USING btree ("date","id");--> statement-breakpoint
CREATE INDEX "transactions_invoice_idx" ON "transactions" USING btree ("invoice_id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transactions_transfer_idx" ON "transactions" USING btree ("transfer_id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transactions_import_batch_idx" ON "transactions" USING btree ("import_batch_id");--> statement-breakpoint
SELECT yufin_attach_audit('accounts');--> statement-breakpoint
SELECT yufin_attach_audit('invoices');--> statement-breakpoint
SELECT yufin_attach_audit('import_batches');--> statement-breakpoint
SELECT yufin_attach_audit('transactions');--> statement-breakpoint
SELECT yufin_attach_audit('balance_snapshots');

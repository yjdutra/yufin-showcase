-- Plano, metas mensais e Caixinha (Etapa 04; ADR 0016). Reversível. Down (manual, nesta ordem;
-- perde plano, metas e a meta da Caixinha):
--   DROP TABLE "savings_goals"; DROP TABLE "budgets"; DROP TABLE "plans";
--   DELETE FROM "balance_snapshots" WHERE "account_id" IN (SELECT "id" FROM "accounts" WHERE "kind" = 'savings');
--   DELETE FROM "accounts" WHERE "kind" = 'savings';
--   ALTER TABLE "accounts" DROP CONSTRAINT "accounts_kind_check";
--   ALTER TABLE "accounts" ADD CONSTRAINT "accounts_kind_check" CHECK ("accounts"."kind" in ('checking', 'credit_card'));
-- (o DELETE exige o dono das migrations com o trigger de auditoria desligado; os triggers caem com
-- as tabelas; a operação de sistema do seed e o audit_log ficam.)
-- As 3 tabelas novas são anexadas à auditoria (ADR 0006) e entram em UNDOABLE_TABLES
-- (apps/api/src/services/undo.ts; ADR 0014). A conta "Caixinha" (kind savings) é criada numa
-- operação de sistema (canal system, ação accounts.seedSavings, fora do undo).
CREATE TABLE "budgets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"target_type" text NOT NULL,
	"category_id" uuid,
	"merchant_id" uuid,
	"amount_cents" bigint NOT NULL,
	"month_from" text NOT NULL,
	"month_to" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "budgets_target_type_check" CHECK ("budgets"."target_type" in ('category', 'merchant')),
	CONSTRAINT "budgets_target_check" CHECK (("budgets"."target_type" = 'category' and "budgets"."category_id" is not null and "budgets"."merchant_id" is null) or ("budgets"."target_type" = 'merchant' and "budgets"."merchant_id" is not null and "budgets"."category_id" is null)),
	CONSTRAINT "budgets_amount_check" CHECK ("budgets"."amount_cents" between 0 and 100000000),
	CONSTRAINT "budgets_month_from_check" CHECK ("budgets"."month_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "budgets_month_to_check" CHECK ("budgets"."month_to" is null or ("budgets"."month_to" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and "budgets"."month_to" >= "budgets"."month_from")),
	CONSTRAINT "budgets_notes_len_check" CHECK (char_length("budgets"."notes") <= 500)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"started_on" date NOT NULL,
	"rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"phases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "plans_title_len_check" CHECK (char_length("plans"."title") between 1 and 120),
	CONSTRAINT "plans_summary_len_check" CHECK (char_length("plans"."summary") <= 2000),
	CONSTRAINT "plans_notes_len_check" CHECK (char_length("plans"."notes") <= 4000),
	CONSTRAINT "plans_rules_check" CHECK (jsonb_typeof("plans"."rules") = 'array' and jsonb_array_length("plans"."rules") <= 20),
	CONSTRAINT "plans_phases_check" CHECK (jsonb_typeof("plans"."phases") = 'array' and jsonb_array_length("plans"."phases") <= 12)
);
--> statement-breakpoint
CREATE TABLE "savings_goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"target_cents" bigint NOT NULL,
	"target_date" date,
	"milestones" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "savings_goals_name_len_check" CHECK (char_length("savings_goals"."name") between 1 and 80),
	CONSTRAINT "savings_goals_target_check" CHECK ("savings_goals"."target_cents" > 0),
	CONSTRAINT "savings_goals_milestones_check" CHECK (jsonb_typeof("savings_goals"."milestones") = 'array' and jsonb_array_length("savings_goals"."milestones") <= 12)
);
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_kind_check";--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_goals" ADD CONSTRAINT "savings_goals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budgets_category_idx" ON "budgets" USING btree ("category_id") WHERE "budgets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "budgets_merchant_idx" ON "budgets" USING btree ("merchant_id") WHERE "budgets"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "plans_single_live_idx" ON "plans" USING btree ((true)) WHERE "plans"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "savings_goals_live_account_idx" ON "savings_goals" USING btree ("account_id") WHERE "savings_goals"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_kind_check" CHECK ("accounts"."kind" in ('checking', 'credit_card', 'savings'));--> statement-breakpoint
SELECT yufin_attach_audit('plans');--> statement-breakpoint
SELECT yufin_attach_audit('budgets');--> statement-breakpoint
SELECT yufin_attach_audit('savings_goals');
--> statement-breakpoint
INSERT INTO "operations" ("id", "channel", "actor", "action") VALUES ('01a0f838-f671-7370-93d3-c60481023e62', 'system', 'migration', 'accounts.seedSavings');
--> statement-breakpoint
SELECT set_config('yufin.op_id', '01a0f838-f671-7370-93d3-c60481023e62', true);
--> statement-breakpoint
INSERT INTO "accounts" ("id", "kind", "name", "institution", "is_primary") VALUES ('01a0f838-f674-7151-8871-3bc06636c106', 'savings', 'Caixinha', 'nubank', true);
--> statement-breakpoint
SELECT set_config('yufin.op_id', '', true);

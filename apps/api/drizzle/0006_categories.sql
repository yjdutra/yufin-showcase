-- Categorias, regras e entidades (Etapa 03, Marco B; ADR 0012). Reversível. Down (manual, nesta
-- ordem; perde categorias, entidades e regras):
--   ALTER TABLE "transactions" DROP COLUMN "category_rule_id", DROP COLUMN "category_source",
--     DROP COLUMN "category_id", DROP COLUMN "merchant_id";
--   DROP TABLE "merchant_aliases"; DROP TABLE "merchants"; DROP TABLE "category_rules";
--   DROP TABLE "categories";
-- (os triggers caem com as tabelas; a operação de sistema do seed e o audit_log ficam.)
-- As 4 tabelas novas são anexadas à auditoria (ADR 0006) ANTES do seed, que roda numa operação de
-- sistema (canal system, ação categories.seed): sem yufin.op_id o trigger recusaria o INSERT. O seed
-- foi gerado de CATEGORY_TAXONOMY (@yufin/domain) por apps/api/scripts/category-seed-sql.ts; os ids
-- ficam fixos aqui. Todas entram em UNDOABLE_TABLES (apps/api/src/services/undo.ts; ADR 0014).
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"parent_id" uuid,
	"key" text,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"system_key" text,
	"color" text NOT NULL,
	"icon" text NOT NULL,
	"is_essential" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "categories_key_unique" UNIQUE("key"),
	CONSTRAINT "categories_system_key_unique" UNIQUE("system_key"),
	CONSTRAINT "categories_kind_check" CHECK ("categories"."kind" in ('expense', 'income', 'transfer', 'debt', 'fee')),
	CONSTRAINT "categories_color_check" CHECK ("categories"."color" in ('cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-neutral', 'interest')),
	CONSTRAINT "categories_name_len_check" CHECK (char_length("categories"."name") between 1 and 60),
	CONSTRAINT "categories_not_own_parent_check" CHECK ("categories"."parent_id" is null or "categories"."parent_id" <> "categories"."id")
);
--> statement-breakpoint
CREATE TABLE "category_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"category_id" uuid NOT NULL,
	"match_type" text NOT NULL,
	"pattern" text NOT NULL,
	"sign" text,
	"account_kind" text,
	"priority" integer DEFAULT 100 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "category_rules_match_type_check" CHECK ("category_rules"."match_type" in ('equals', 'prefix', 'contains')),
	CONSTRAINT "category_rules_sign_check" CHECK ("category_rules"."sign" in ('negative', 'positive')),
	CONSTRAINT "category_rules_account_kind_check" CHECK ("category_rules"."account_kind" in ('checking', 'credit_card')),
	CONSTRAINT "category_rules_pattern_len_check" CHECK (char_length("category_rules"."pattern") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "merchant_aliases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"merchant_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_aliases_key_unique" UNIQUE("key"),
	CONSTRAINT "merchant_aliases_key_len_check" CHECK (char_length("merchant_aliases"."key") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"kind" text DEFAULT 'unknown' NOT NULL,
	"category_id" uuid,
	"notes" text,
	"is_essential" boolean DEFAULT false NOT NULL,
	"merged_into_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchants_kind_check" CHECK ("merchants"."kind" in ('business', 'person', 'government', 'unknown')),
	CONSTRAINT "merchants_display_name_len_check" CHECK (char_length("merchants"."display_name") between 1 and 80),
	CONSTRAINT "merchants_notes_len_check" CHECK (char_length("merchants"."notes") <= 500)
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "merchant_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "category_source" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "category_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_aliases" ADD CONSTRAINT "merchant_aliases_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_merged_into_id_merchants_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_live_name_idx" ON "categories" USING btree (coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),lower("name")) WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_rules_live_pattern_idx" ON "category_rules" USING btree ("match_type","pattern",coalesce("sign", ''),coalesce("account_kind", '')) WHERE "category_rules"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "category_rules_category_idx" ON "category_rules" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "merchant_aliases_merchant_idx" ON "merchant_aliases" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "merchants_category_idx" ON "merchants" USING btree ("category_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_rule_id_category_rules_id_fk" FOREIGN KEY ("category_rule_id") REFERENCES "public"."category_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transactions_category_idx" ON "transactions" USING btree ("category_id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transactions_merchant_idx" ON "transactions" USING btree ("merchant_id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_source_check" CHECK ("transactions"."category_source" in ('manual', 'system', 'merchant', 'rule'));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_consistency_check" CHECK (("transactions"."category_id" is null) = ("transactions"."category_source" is null));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_rule_check" CHECK ("transactions"."category_rule_id" is null or "transactions"."category_source" = 'rule');--> statement-breakpoint
SELECT yufin_attach_audit('categories');--> statement-breakpoint
SELECT yufin_attach_audit('category_rules');--> statement-breakpoint
SELECT yufin_attach_audit('merchants');--> statement-breakpoint
SELECT yufin_attach_audit('merchant_aliases');
--> statement-breakpoint
INSERT INTO "operations" ("id", "channel", "actor", "action") VALUES ('01a0f7c3-c458-76d1-a747-374ba35f668c', 'system', 'migration', 'categories.seed');
--> statement-breakpoint
SELECT set_config('yufin.op_id', '01a0f7c3-c458-76d1-a747-374ba35f668c', true);
--> statement-breakpoint
INSERT INTO "categories" ("id", "parent_id", "key", "name", "kind", "system_key", "color", "icon", "is_essential", "sort_order") VALUES
	('01a0f7c3-c459-736a-aba2-fd26b9c1f65b', NULL, 'moradia', 'Moradia', 'expense', NULL, 'cat-1', 'House', false, 0),
	('01a0f7c3-c459-736a-aba3-033db23f0177', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.aluguel', 'Aluguel', 'expense', NULL, 'cat-1', 'KeyRound', true, 0),
	('01a0f7c3-c459-736a-aba3-044847055b97', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.condominio', 'Condomínio', 'expense', NULL, 'cat-1', 'Building2', true, 1),
	('01a0f7c3-c459-736a-aba3-0850b0aebcbd', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.energia', 'Energia', 'expense', NULL, 'cat-1', 'Zap', true, 2),
	('01a0f7c3-c459-736a-aba3-0caf05db5333', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.agua', 'Água e esgoto', 'expense', NULL, 'cat-1', 'Droplet', true, 3),
	('01a0f7c3-c459-736a-aba3-11dacf7748dd', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.gas', 'Gás', 'expense', NULL, 'cat-1', 'Flame', true, 4),
	('01a0f7c3-c459-736a-aba3-17e7317daeef', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.internet', 'Internet e TV', 'expense', NULL, 'cat-1', 'Wifi', true, 5),
	('01a0f7c3-c459-736a-aba3-1bd3822bb900', '01a0f7c3-c459-736a-aba2-fd26b9c1f65b', 'moradia.manutencao', 'Manutenção da casa', 'expense', NULL, 'cat-1', 'Wrench', false, 6),
	('01a0f7c3-c459-736a-aba3-1ef1398ed0ce', NULL, 'alimentacao', 'Alimentação', 'expense', NULL, 'cat-2', 'UtensilsCrossed', false, 1),
	('01a0f7c3-c459-736a-aba3-22618851155c', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.mercado', 'Mercado', 'expense', NULL, 'cat-2', 'ShoppingCart', true, 0),
	('01a0f7c3-c459-736a-aba3-2548df5aa8e7', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.marmita', 'Marmita e refeição do dia a dia', 'expense', NULL, 'cat-2', 'Soup', true, 1),
	('01a0f7c3-c459-736a-aba3-29456f0ecb30', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.restaurantes', 'Restaurantes e bares', 'expense', NULL, 'cat-2', 'Utensils', false, 2),
	('01a0f7c3-c459-736a-aba3-2cd08ef68b44', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.delivery', 'Delivery', 'expense', NULL, 'cat-2', 'Bike', false, 3),
	('01a0f7c3-c459-736a-aba3-302bcdfffdb0', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.padaria_lanches', 'Padaria e lanches', 'expense', NULL, 'cat-2', 'Croissant', false, 4),
	('01a0f7c3-c459-736a-aba3-361819b502d1', '01a0f7c3-c459-736a-aba3-1ef1398ed0ce', 'alimentacao.bebidas', 'Bebidas', 'expense', NULL, 'cat-2', 'Beer', false, 5),
	('01a0f7c3-c459-736a-aba3-3b63dd5583a5', NULL, 'transporte', 'Transporte', 'expense', NULL, 'cat-3', 'Car', false, 2),
	('01a0f7c3-c459-736a-aba3-3eaa0ceb5bbf', '01a0f7c3-c459-736a-aba3-3b63dd5583a5', 'transporte.aplicativo', 'Aplicativo (Uber, 99)', 'expense', NULL, 'cat-3', 'CarTaxiFront', false, 0),
	('01a0f7c3-c459-736a-aba3-436a76bac8aa', '01a0f7c3-c459-736a-aba3-3b63dd5583a5', 'transporte.combustivel', 'Combustível', 'expense', NULL, 'cat-3', 'Fuel', true, 1),
	('01a0f7c3-c459-736a-aba3-4483463b2412', '01a0f7c3-c459-736a-aba3-3b63dd5583a5', 'transporte.publico', 'Transporte público', 'expense', NULL, 'cat-3', 'Bus', true, 2),
	('01a0f7c3-c459-736a-aba3-4b622b651d34', '01a0f7c3-c459-736a-aba3-3b63dd5583a5', 'transporte.estacionamento', 'Estacionamento e pedágio', 'expense', NULL, 'cat-3', 'SquareParking', false, 3),
	('01a0f7c3-c459-736a-aba3-4f828eaab2ba', '01a0f7c3-c459-736a-aba3-3b63dd5583a5', 'transporte.veiculo', 'Manutenção e seguro do veículo', 'expense', NULL, 'cat-3', 'CarFront', false, 4),
	('01a0f7c3-c459-736a-aba3-511badb06214', NULL, 'saude', 'Saúde', 'expense', NULL, 'cat-4', 'HeartPulse', false, 3),
	('01a0f7c3-c459-736a-aba3-57dd6c740dbe', '01a0f7c3-c459-736a-aba3-511badb06214', 'saude.farmacia', 'Farmácia', 'expense', NULL, 'cat-4', 'Pill', true, 0),
	('01a0f7c3-c459-736a-aba3-5b190cd26e65', '01a0f7c3-c459-736a-aba3-511badb06214', 'saude.consultas', 'Consultas e exames', 'expense', NULL, 'cat-4', 'Stethoscope', true, 1),
	('01a0f7c3-c459-736a-aba3-5c7fd9e6389c', '01a0f7c3-c459-736a-aba3-511badb06214', 'saude.plano', 'Plano e convênio', 'expense', NULL, 'cat-4', 'ShieldPlus', true, 2),
	('01a0f7c3-c459-736a-aba3-61f8957514f5', '01a0f7c3-c459-736a-aba3-511badb06214', 'saude.academia', 'Academia e esporte', 'expense', NULL, 'cat-4', 'Dumbbell', false, 3),
	('01a0f7c3-c459-736a-aba3-645fc6549429', NULL, 'contas', 'Contas e assinaturas', 'expense', NULL, 'cat-5', 'Receipt', false, 4),
	('01a0f7c3-c459-736a-aba3-692c431c2476', '01a0f7c3-c459-736a-aba3-645fc6549429', 'contas.celular', 'Celular', 'expense', NULL, 'cat-5', 'Smartphone', true, 0),
	('01a0f7c3-c459-736a-aba3-6d9d372d196b', '01a0f7c3-c459-736a-aba3-645fc6549429', 'contas.streaming', 'Streaming', 'expense', NULL, 'cat-5', 'Tv', false, 1),
	('01a0f7c3-c459-736a-aba3-7038969f2d04', '01a0f7c3-c459-736a-aba3-645fc6549429', 'contas.digitais', 'Apps e serviços digitais', 'expense', NULL, 'cat-5', 'Cloud', false, 2),
	('01a0f7c3-c45a-7239-b3a0-15f34f901c12', '01a0f7c3-c459-736a-aba3-645fc6549429', 'contas.seguros', 'Seguros', 'expense', NULL, 'cat-5', 'Shield', false, 3),
	('01a0f7c3-c45a-7239-b3a0-1821f13ec036', NULL, 'compras', 'Compras', 'expense', NULL, 'cat-1', 'ShoppingBag', false, 5),
	('01a0f7c3-c45a-7239-b3a0-1eb98bd2f5cc', '01a0f7c3-c45a-7239-b3a0-1821f13ec036', 'compras.roupas', 'Roupas e calçados', 'expense', NULL, 'cat-1', 'Shirt', false, 0),
	('01a0f7c3-c45a-7239-b3a0-23d47a677991', '01a0f7c3-c45a-7239-b3a0-1821f13ec036', 'compras.eletronicos', 'Eletrônicos', 'expense', NULL, 'cat-1', 'Laptop', false, 1),
	('01a0f7c3-c45a-7239-b3a0-2456927547f0', '01a0f7c3-c45a-7239-b3a0-1821f13ec036', 'compras.casa', 'Casa e utilidades', 'expense', NULL, 'cat-1', 'Sofa', false, 2),
	('01a0f7c3-c45a-7239-b3a0-2862920ef7c1', '01a0f7c3-c45a-7239-b3a0-1821f13ec036', 'compras.diversos', 'Compras online e diversos', 'expense', NULL, 'cat-1', 'Package', false, 3),
	('01a0f7c3-c45a-7239-b3a0-2e70c8b0d11c', NULL, 'lazer', 'Lazer', 'expense', NULL, 'cat-2', 'PartyPopper', false, 6),
	('01a0f7c3-c45a-7239-b3a0-305fa8ea14bd', '01a0f7c3-c45a-7239-b3a0-2e70c8b0d11c', 'lazer.eventos', 'Eventos e shows', 'expense', NULL, 'cat-2', 'Ticket', false, 0),
	('01a0f7c3-c45a-7239-b3a0-34d15e1bd42e', '01a0f7c3-c45a-7239-b3a0-2e70c8b0d11c', 'lazer.passeios', 'Cinema e passeios', 'expense', NULL, 'cat-2', 'Clapperboard', false, 1),
	('01a0f7c3-c45a-7239-b3a0-3b22d652c61e', '01a0f7c3-c45a-7239-b3a0-2e70c8b0d11c', 'lazer.viagens', 'Viagens', 'expense', NULL, 'cat-2', 'Plane', false, 2),
	('01a0f7c3-c45a-7239-b3a0-3fae8a66e47a', '01a0f7c3-c45a-7239-b3a0-2e70c8b0d11c', 'lazer.hobbies', 'Jogos e hobbies', 'expense', NULL, 'cat-2', 'Gamepad2', false, 3),
	('01a0f7c3-c45a-7239-b3a0-402a2cc53cab', NULL, 'educacao', 'Educação', 'expense', NULL, 'cat-3', 'GraduationCap', false, 7),
	('01a0f7c3-c45a-7239-b3a0-44c8d099e0a5', '01a0f7c3-c45a-7239-b3a0-402a2cc53cab', 'educacao.cursos', 'Cursos e mensalidades', 'expense', NULL, 'cat-3', 'School', false, 0),
	('01a0f7c3-c45a-7239-b3a0-4b9ac74843a2', '01a0f7c3-c45a-7239-b3a0-402a2cc53cab', 'educacao.livros', 'Livros e material', 'expense', NULL, 'cat-3', 'BookOpen', false, 1),
	('01a0f7c3-c45a-7239-b3a0-4c25e0f8c1fe', NULL, 'cuidados', 'Cuidados pessoais', 'expense', NULL, 'cat-4', 'Sparkles', false, 8),
	('01a0f7c3-c45a-7239-b3a0-51c676853bc8', '01a0f7c3-c45a-7239-b3a0-4c25e0f8c1fe', 'cuidados.beleza', 'Beleza e higiene', 'expense', NULL, 'cat-4', 'Scissors', false, 0),
	('01a0f7c3-c45a-7239-b3a0-57ed94b46c88', NULL, 'pessoas', 'Pessoas e família', 'expense', NULL, 'cat-5', 'Users', false, 9),
	('01a0f7c3-c45a-7239-b3a0-5b8703b21ca9', '01a0f7c3-c45a-7239-b3a0-57ed94b46c88', 'pessoas.familia', 'Família', 'expense', NULL, 'cat-5', 'HeartHandshake', false, 0),
	('01a0f7c3-c45a-7239-b3a0-5f3260646a11', '01a0f7c3-c45a-7239-b3a0-57ed94b46c88', 'pessoas.presentes', 'Presentes e doações', 'expense', NULL, 'cat-5', 'Gift', false, 1),
	('01a0f7c3-c45a-7239-b3a0-608ddfe19618', '01a0f7c3-c45a-7239-b3a0-57ed94b46c88', 'pessoas.servicos', 'Serviços de autônomos', 'expense', NULL, 'cat-5', 'Hammer', false, 2),
	('01a0f7c3-c45a-7239-b3a0-64e53d251167', NULL, 'pets', 'Pets', 'expense', NULL, 'cat-1', 'PawPrint', false, 10),
	('01a0f7c3-c45a-7239-b3a0-68806e603433', '01a0f7c3-c45a-7239-b3a0-64e53d251167', 'pets.cuidados', 'Ração e veterinário', 'expense', NULL, 'cat-1', 'Bone', false, 0),
	('01a0f7c3-c45a-7239-b3a0-6cebf48e38a9', NULL, 'impostos', 'Impostos e taxas', 'expense', NULL, 'cat-2', 'Landmark', false, 11),
	('01a0f7c3-c45a-7239-b3a0-71e1fac989ca', '01a0f7c3-c45a-7239-b3a0-6cebf48e38a9', 'impostos.impostos', 'Impostos', 'expense', NULL, 'cat-2', 'Landmark', true, 0),
	('01a0f7c3-c45a-7239-b3a0-74cf7e401c2f', '01a0f7c3-c45a-7239-b3a0-6cebf48e38a9', 'impostos.taxas', 'Taxas e documentos', 'expense', NULL, 'cat-2', 'FileText', false, 1),
	('01a0f7c3-c45a-7239-b3a0-7bfcd572388f', NULL, 'dividas', 'Dívidas', 'expense', NULL, 'cat-3', 'HandCoins', false, 12),
	('01a0f7c3-c45a-7239-b3a0-7e90e12afe2d', '01a0f7c3-c45a-7239-b3a0-7bfcd572388f', 'dividas.pagamento', 'Pagamento de dívida ou empréstimo', 'expense', NULL, 'cat-3', 'Banknote', false, 0),
	('01a0f7c3-c45a-7239-b3a0-81037e6ae161', NULL, 'outros', 'Outros', 'expense', NULL, 'cat-neutral', 'CircleEllipsis', false, 13),
	('01a0f7c3-c45a-7239-b3a0-867a5e86489c', '01a0f7c3-c45a-7239-b3a0-81037e6ae161', 'outros.gastos', 'Outros gastos', 'expense', NULL, 'cat-neutral', 'CircleEllipsis', false, 0),
	('01a0f7c3-c45a-7239-b3a0-8b858a909eb0', '01a0f7c3-c45a-7239-b3a0-81037e6ae161', 'outros.saques', 'Saques', 'expense', NULL, 'cat-neutral', 'Banknote', false, 1),
	('01a0f7c3-c45a-7239-b3a0-8fd0897745c3', NULL, 'receitas', 'Receitas', 'income', NULL, 'cat-6', 'Wallet', false, 14),
	('01a0f7c3-c45a-7239-b3a0-911fb16eb3b6', '01a0f7c3-c45a-7239-b3a0-8fd0897745c3', 'receitas.salario', 'Salário', 'income', NULL, 'cat-6', 'Briefcase', false, 0),
	('01a0f7c3-c45a-7239-b3a0-94d9b3a2d156', '01a0f7c3-c45a-7239-b3a0-8fd0897745c3', 'receitas.cashback', 'Cashback', 'income', NULL, 'cat-6', 'Coins', false, 1),
	('01a0f7c3-c45a-7239-b3a0-98a41f8ed4f6', '01a0f7c3-c45a-7239-b3a0-8fd0897745c3', 'receitas.reembolsos', 'Reembolsos e devoluções', 'income', NULL, 'cat-6', 'RotateCcw', false, 2),
	('01a0f7c3-c45a-7239-b3a0-9f9d8b0243b3', '01a0f7c3-c45a-7239-b3a0-8fd0897745c3', 'receitas.rendimentos', 'Rendimentos', 'income', NULL, 'cat-6', 'PiggyBank', false, 3),
	('01a0f7c3-c45a-7239-b3a0-a1d1ba287bce', '01a0f7c3-c45a-7239-b3a0-8fd0897745c3', 'receitas.outras', 'Outras receitas', 'income', NULL, 'cat-6', 'CirclePlus', false, 4),
	('01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', NULL, 'transferencia', 'Transferências', 'transfer', 'transferencia', 'cat-neutral', 'ArrowLeftRight', false, 15),
	('01a0f7c3-c45a-7239-b3a0-a8bcac9d3249', '01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', 'transferencia.pagamento_fatura', 'Pagamento de fatura', 'transfer', 'transferencia.pagamento_fatura', 'cat-neutral', 'CreditCard', false, 0),
	('01a0f7c3-c45a-7239-b3a0-adbf537e9db9', '01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', 'transferencia.pix_credito', 'Pix no crédito', 'transfer', 'transferencia.pix_credito', 'cat-neutral', 'QrCode', false, 1),
	('01a0f7c3-c45a-7239-b3a0-b00c942fe573', '01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', 'transferencia.limite_convertido', 'Limite convertido em saldo', 'transfer', 'transferencia.limite_convertido', 'cat-neutral', 'ArrowLeftRight', false, 2),
	('01a0f7c3-c45a-7239-b3a0-b522bd1261fa', '01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', 'transferencia.reserva', 'Reserva (RDB e caixinhas)', 'transfer', 'transferencia.reserva', 'cat-neutral', 'PiggyBank', false, 3),
	('01a0f7c3-c45a-7239-b3a0-bb7d4254370f', '01a0f7c3-c45a-7239-b3a0-a46dbfe16b12', 'transferencia.entre_contas', 'Entre contas próprias', 'transfer', 'transferencia.entre_contas', 'cat-neutral', 'ArrowLeftRight', false, 4),
	('01a0f7c3-c45a-7239-b3a0-bc466383c3ea', NULL, 'movimento_divida', 'Movimento de dívida', 'debt', 'movimento_divida', 'cat-neutral', 'Layers', false, 16),
	('01a0f7c3-c45a-7239-b3a0-c39312d6861f', '01a0f7c3-c45a-7239-b3a0-bc466383c3ea', 'movimento_divida.parcelamento_fatura', 'Parcelamento de fatura', 'debt', 'movimento_divida.parcelamento_fatura', 'cat-neutral', 'Layers', false, 0),
	('01a0f7c3-c45a-7239-b3a0-c728e266876d', '01a0f7c3-c45a-7239-b3a0-bc466383c3ea', 'movimento_divida.saldo_anterior', 'Saldo de fatura anterior', 'debt', 'movimento_divida.saldo_anterior', 'cat-neutral', 'Layers', false, 1),
	('01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', NULL, 'encargos', 'Juros e encargos', 'fee', 'encargos', 'interest', 'Percent', false, 17),
	('01a0f7c3-c45a-7239-b3a0-cefe9c279e9e', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.juros_rotativo', 'Juros do rotativo', 'fee', 'encargos.juros_rotativo', 'interest', 'Percent', false, 0),
	('01a0f7c3-c45a-7239-b3a0-d2ab684ff08f', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.juros_parcelamento', 'Juros de parcelamento', 'fee', 'encargos.juros_parcelamento', 'interest', 'Percent', false, 1),
	('01a0f7c3-c45a-7239-b3a0-d70f156829ce', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.juros_pix_credito', 'Juros do Pix no crédito', 'fee', 'encargos.juros_pix_credito', 'interest', 'Percent', false, 2),
	('01a0f7c3-c45a-7239-b3a0-dbb5b375f4c5', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.juros_mora', 'Juros de mora', 'fee', 'encargos.juros_mora', 'interest', 'Percent', false, 3),
	('01a0f7c3-c45a-7239-b3a0-df861e073bfe', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.multa', 'Multa por atraso', 'fee', 'encargos.multa', 'interest', 'Percent', false, 4),
	('01a0f7c3-c45a-7239-b3a0-e1ab6855ed4a', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.iof', 'IOF', 'fee', 'encargos.iof', 'interest', 'Percent', false, 5),
	('01a0f7c3-c45a-7239-b3a0-e48a6a31a77e', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.iof_internacional', 'IOF de compra internacional', 'fee', 'encargos.iof_internacional', 'interest', 'Percent', false, 6),
	('01a0f7c3-c45a-7239-b3a0-e888c350b626', '01a0f7c3-c45a-7239-b3a0-c8cef6a392fa', 'encargos.tarifa', 'Tarifas', 'fee', 'encargos.tarifa', 'interest', 'Percent', false, 7),
	('01a0f7c3-c45a-7239-b3a0-eeca65a20566', NULL, 'estornos', 'Estornos', 'expense', 'estornos', 'cat-neutral', 'RotateCcw', false, 18),
	('01a0f7c3-c45a-7239-b3a0-f13a5e1f4040', NULL, 'a_classificar', 'A classificar', 'expense', 'a_classificar', 'cat-neutral', 'CircleHelp', false, 19);
--> statement-breakpoint
SELECT set_config('yufin.op_id', '', true);

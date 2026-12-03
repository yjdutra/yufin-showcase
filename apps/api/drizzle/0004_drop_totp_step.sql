-- Login web só com senha (ADR 0010, revisão 2026-09-30): sai o anti-replay do TOTP.
-- Reversível em esquema, não em dados (os steps gravados se perdem). Down (manual):
--   ALTER TABLE "auth_sessions" ADD COLUMN "totp_step" bigint;
--   ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_totp_step_unique" UNIQUE("totp_step");
-- O NOT NULL original só volta depois de preencher ou apagar as linhas existentes.
ALTER TABLE "auth_sessions" DROP CONSTRAINT "auth_sessions_totp_step_unique";--> statement-breakpoint
ALTER TABLE "auth_sessions" DROP COLUMN "totp_step";
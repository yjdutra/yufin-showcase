-- Sessões web (ADR 0010). Reversível. Down (manual):
--   DROP TABLE "auth_sessions";
-- Sem yufin_attach_audit de propósito: auth_sessions é a exceção à auditoria por trigger
-- registrada no ADR 0010 (a própria linha é o registro; hashes de token não vão ao audit_log).
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"credential_fp" text NOT NULL,
	"totp_step" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"revoked_by" text,
	"user_agent" text,
	"ip" text,
	CONSTRAINT "auth_sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "auth_sessions_totp_step_unique" UNIQUE("totp_step"),
	CONSTRAINT "auth_sessions_revoked_reason_check" CHECK ("auth_sessions"."revoked_reason" in ('logout', 'revoke_all', 'revoke_others')),
	CONSTRAINT "auth_sessions_revoked_consistency_check" CHECK (("auth_sessions"."revoked_at" is null) = ("auth_sessions"."revoked_reason" is null)),
	CONSTRAINT "auth_sessions_user_agent_len_check" CHECK (char_length("auth_sessions"."user_agent") <= 200)
);

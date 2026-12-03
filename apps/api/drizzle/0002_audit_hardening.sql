-- Endurecimento da auditoria (achado A3 da revisão da Etapa 01; ADR 0006). Reversível.
-- (1) TRUNCATE em audit_log e operations falha com YF002 (append-only; BEFORE UPDATE OR DELETE
--     não pega TRUNCATE).
-- (2) operations é imutável: DELETE falha com YF002; UPDATE só pode definir undone_by uma única vez
--     (NULL para valor, nenhuma outra coluna muda); qualquer outro UPDATE falha com YF002.
-- (3) yufin_attach_audit passa a criar também o trigger audit_truncate (TRUNCATE em tabela auditada
--     falha com YF001: não há como auditar linha a linha). Aplicado às tabelas já anexadas (settings).
-- Down (manual, ordem inversa):
--   DROP TRIGGER audit_truncate ON "settings";
--   CREATE OR REPLACE FUNCTION yufin_attach_audit(tbl regclass, pk text DEFAULT 'id') RETURNS void
--     LANGUAGE plpgsql AS $$ BEGIN EXECUTE format('CREATE TRIGGER audit_row AFTER INSERT OR UPDATE
--     OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION yufin_audit(%L)', tbl, pk); END $$;
--   ALTER FUNCTION yufin_attach_audit(regclass, text) RESET search_path;
--   DROP TRIGGER operations_immutable ON "operations"; DROP TRIGGER operations_no_truncate ON "operations";
--   DROP TRIGGER audit_log_no_truncate ON "audit_log";
--   DROP FUNCTION yufin_audit_truncate(); DROP FUNCTION yufin_operations_guard();
--   ALTER FUNCTION yufin_append_only() RESET search_path;
-- Marcador de breakpoint do drizzle-kit entre comandos; nunca escrito em comentário.
ALTER FUNCTION yufin_append_only() SET search_path = public, pg_temp;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION yufin_append_only();
--> statement-breakpoint
CREATE TRIGGER operations_no_truncate BEFORE TRUNCATE ON operations FOR EACH STATEMENT EXECUTE FUNCTION yufin_append_only();
--> statement-breakpoint
CREATE FUNCTION yufin_operations_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.undone_by IS NULL
     AND NEW.undone_by IS NOT NULL
     AND (to_jsonb(NEW) - 'undone_by') = (to_jsonb(OLD) - 'undone_by') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'operations é imutável (só undone_by pode ser definido, uma única vez)'
    USING ERRCODE = 'YF002';
END $$;
--> statement-breakpoint
CREATE TRIGGER operations_immutable BEFORE UPDATE OR DELETE ON operations FOR EACH ROW EXECUTE FUNCTION yufin_operations_guard();
--> statement-breakpoint
CREATE FUNCTION yufin_audit_truncate() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE em % não é auditável; use DELETE (soft delete) dentro de uma operação', TG_TABLE_NAME
    USING ERRCODE = 'YF001';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION yufin_attach_audit(tbl regclass, pk text DEFAULT 'id') RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  EXECUTE format('CREATE OR REPLACE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION yufin_audit(%L)', tbl, pk);
  EXECUTE format('CREATE OR REPLACE TRIGGER audit_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION yufin_audit_truncate()', tbl);
END $$;
--> statement-breakpoint
DO $$
DECLARE t regclass;
BEGIN
  FOR t IN
    SELECT tgrelid::regclass FROM pg_trigger
    WHERE tgname = 'audit_row' AND tgfoid = 'yufin_audit()'::regprocedure AND NOT tgisinternal
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER audit_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION yufin_audit_truncate()', t);
  END LOOP;
END $$;

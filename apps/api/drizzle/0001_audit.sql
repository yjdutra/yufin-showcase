-- Auditoria por trigger (ADR 0006). Reversível. Down (manual):
--   DROP TRIGGER audit_row ON "settings"; DROP TRIGGER audit_log_append_only ON "audit_log";
--   DROP FUNCTION yufin_attach_audit(regclass, text); DROP FUNCTION yufin_append_only(); DROP FUNCTION yufin_audit();
-- Convenção: toda migration que cria tabela de negócio chama SELECT yufin_attach_audit('<tabela>');
-- (pk diferente de "id": segundo argumento). Event triggers não disparam no PGlite: não usar.
-- Entre comandos, o marcador de breakpoint do drizzle-kit é obrigatório (PGlite usa protocolo
-- estendido). Não escreva o marcador literal em comentários: o migrator divide o arquivo nele.
CREATE FUNCTION yufin_audit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE op uuid; pk text := coalesce(TG_ARGV[0], 'id'); b jsonb; a jsonb;
BEGIN
  op := nullif(current_setting('yufin.op_id', true), '')::uuid;
  IF op IS NULL THEN
    RAISE EXCEPTION 'mutação em % sem operação no contexto', TG_TABLE_NAME USING ERRCODE = 'YF001';
  END IF;
  IF TG_OP <> 'INSERT' THEN b := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN a := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND a = b THEN RETURN NEW; END IF;
  INSERT INTO audit_log(op_id, table_name, row_id, action, before, after)
    VALUES (op, TG_TABLE_NAME, coalesce(a, b) ->> pk, lower(TG_OP), b, a);
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE FUNCTION yufin_attach_audit(tbl regclass, pk text DEFAULT 'id') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION yufin_audit(%L)', tbl, pk);
END $$;
--> statement-breakpoint
CREATE FUNCTION yufin_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% é append-only', TG_TABLE_NAME USING ERRCODE = 'YF002'; END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION yufin_append_only();
--> statement-breakpoint
SELECT yufin_attach_audit('settings', 'key');

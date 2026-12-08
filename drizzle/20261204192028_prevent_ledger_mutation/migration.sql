CREATE FUNCTION "prevent_ledger_mutation"()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Ledger table % is immutable: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "journal_entries_immutable"
BEFORE UPDATE OR DELETE ON "journal_entries"
FOR EACH ROW EXECUTE FUNCTION "prevent_ledger_mutation"();--> statement-breakpoint
CREATE TRIGGER "ledger_postings_immutable"
BEFORE UPDATE OR DELETE ON "ledger_postings"
FOR EACH ROW EXECUTE FUNCTION "prevent_ledger_mutation"();--> statement-breakpoint
CREATE TRIGGER "reserve_entries_immutable"
BEFORE UPDATE OR DELETE ON "reserve_entries"
FOR EACH ROW EXECUTE FUNCTION "prevent_ledger_mutation"();--> statement-breakpoint
CREATE FUNCTION "prevent_ledger_truncate"()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Ledger table % is immutable: TRUNCATE is not allowed', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "journal_entries_no_truncate"
BEFORE TRUNCATE ON "journal_entries"
FOR EACH STATEMENT EXECUTE FUNCTION "prevent_ledger_truncate"();--> statement-breakpoint
CREATE TRIGGER "ledger_postings_no_truncate"
BEFORE TRUNCATE ON "ledger_postings"
FOR EACH STATEMENT EXECUTE FUNCTION "prevent_ledger_truncate"();--> statement-breakpoint
CREATE TRIGGER "reserve_entries_no_truncate"
BEFORE TRUNCATE ON "reserve_entries"
FOR EACH STATEMENT EXECUTE FUNCTION "prevent_ledger_truncate"();--> statement-breakpoint
CREATE FUNCTION "assert_journal_entry_balanced"()
RETURNS trigger AS $$
DECLARE
  total_debits numeric;
  total_credits numeric;
  leg_count integer;
  currency_count integer;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN lp."type" = 'debit' THEN lp."amount" ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lp."type" = 'credit' THEN lp."amount" ELSE 0 END), 0),
    COUNT(*)
  INTO total_debits, total_credits, leg_count
  FROM "ledger_postings" lp
  WHERE lp."journal_entry_id" = NEW."journal_entry_id";

  IF leg_count < 2 THEN
    RAISE EXCEPTION 'Lançamento % inválido: exige ao menos 2 pernas (débito e crédito)', NEW."journal_entry_id";
  END IF;

  IF total_debits <> total_credits THEN
    RAISE EXCEPTION 'Lançamento % desbalanceado: débitos % <> créditos %', NEW."journal_entry_id", total_debits, total_credits;
  END IF;

  SELECT COUNT(DISTINCT a."currency")
  INTO currency_count
  FROM "ledger_postings" lp
  JOIN "accounts" a ON a."id" = lp."account_id"
  WHERE lp."journal_entry_id" = NEW."journal_entry_id";

  IF currency_count > 1 THEN
    RAISE EXCEPTION 'Lançamento % inválido: pernas com moedas diferentes', NEW."journal_entry_id";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "ledger_postings_balanced"
AFTER INSERT ON "ledger_postings"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_journal_entry_balanced"();

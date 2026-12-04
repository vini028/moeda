CREATE OR REPLACE FUNCTION "prevent_ledger_mutation"()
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
FOR EACH ROW EXECUTE FUNCTION "prevent_ledger_mutation"();

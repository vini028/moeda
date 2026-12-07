CREATE TABLE "ledger_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
	"journal_entry_id" uuid NOT NULL REFERENCES "journal_entries"("id") ON DELETE RESTRICT,
	"amount" numeric(36,8) NOT NULL,
	"type" varchar(10) NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_postings_type_check" CHECK ("type" in ('debit', 'credit')),
	CONSTRAINT "ledger_postings_amount_positive_check" CHECK ("amount" > 0)
);

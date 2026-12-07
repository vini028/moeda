CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"description" varchar(255) NOT NULL,
	"type" varchar(20) NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_type_check" CHECK ("type" in ('credit', 'debit', 'transfer', 'hold', 'release', 'capture'))
);

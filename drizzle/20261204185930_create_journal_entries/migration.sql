CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"description" varchar(255) NOT NULL,
	"type" varchar(20) NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"reference" varchar(255),
	"idempotency_key" varchar(255),
	"hold_id" uuid REFERENCES "holds"("id") ON DELETE RESTRICT,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_type_check" CHECK ("type" in ('mint', 'burn', 'transfer', 'hold', 'release', 'capture')),
	CONSTRAINT "journal_entries_hold_consistency_check" CHECK ((("type" in ('hold', 'release', 'capture') and "hold_id" is not null) or ("type" not in ('hold', 'release', 'capture') and "hold_id" is null)))
);

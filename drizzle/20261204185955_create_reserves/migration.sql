CREATE TABLE "reserves" (
	"currency" varchar(16) PRIMARY KEY,
	"balance" numeric(36,8) DEFAULT '0' NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "reserves_currency_check" CHECK ("currency" ~ '^[A-Z0-9]{2,16}$'),
	CONSTRAINT "reserves_balance_non_negative_check" CHECK ("balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reserve_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"currency" varchar(16) NOT NULL REFERENCES "reserves"("currency") ON DELETE RESTRICT,
	"type" varchar(16) NOT NULL,
	"amount" numeric(36,8) NOT NULL,
	"reference" varchar(255),
	"description" varchar(255) NOT NULL,
	"created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"idempotency_key" varchar(255),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "reserve_entries_type_check" CHECK ("type" in ('deposit', 'withdrawal')),
	CONSTRAINT "reserve_entries_amount_positive_check" CHECK ("amount" > 0)
);

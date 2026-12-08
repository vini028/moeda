CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"type" varchar(16) DEFAULT 'USER' NOT NULL,
	"currency" varchar(16) DEFAULT 'STBC' NOT NULL,
	"balance" numeric(36,8) DEFAULT '0' NOT NULL,
	"locked_balance" numeric(36,8) DEFAULT '0' NOT NULL,
	"status" varchar(20) DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_type_check" CHECK ("type" in ('USER', 'SYSTEM', 'ESCROW')),
	CONSTRAINT "accounts_status_check" CHECK ("status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "accounts_currency_check" CHECK ("currency" ~ '^[A-Z0-9]{2,16}$'),
	CONSTRAINT "accounts_owner_check" CHECK (("type" = 'USER' AND "user_id" is not null) or ("type" <> 'USER' AND "user_id" is null)),
	CONSTRAINT "accounts_locked_balance_non_negative_check" CHECK ("locked_balance" >= 0),
	CONSTRAINT "accounts_user_balance_non_negative_check" CHECK ("type" <> 'USER' OR "balance" >= 0),
	CONSTRAINT "accounts_user_locked_within_balance_check" CHECK ("type" <> 'USER' OR "locked_balance" <= "balance"),
	CONSTRAINT "accounts_escrow_balance_non_negative_check" CHECK ("type" <> 'ESCROW' OR "balance" >= 0),
	CONSTRAINT "accounts_internal_no_locked_balance_check" CHECK ("type" = 'USER' OR "locked_balance" = 0),
	CONSTRAINT "accounts_system_balance_non_positive_check" CHECK ("type" <> 'SYSTEM' OR "balance" <= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_user_currency_unique" ON "accounts" ("user_id","currency") WHERE "type" = 'USER';--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_internal_currency_unique" ON "accounts" ("type","currency") WHERE "type" <> 'USER';

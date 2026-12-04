CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"type" varchar(16) DEFAULT 'USER' NOT NULL,
	"currency" varchar(16) DEFAULT 'STBC' NOT NULL,
	"balance" numeric(36,8) DEFAULT '0' NOT NULL,
	"locked_balance" numeric(36,8) DEFAULT '0' NOT NULL,
	"status" varchar(20) DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_type_check" CHECK ("type" in ('USER', 'SYSTEM', 'ESCROW')),
	CONSTRAINT "accounts_owner_check" CHECK (("type" = 'USER' AND "user_id" is not null) or ("type" <> 'USER' AND "user_id" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_user_currency_unique" ON "accounts" ("user_id","currency") WHERE "type" = 'USER';--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_internal_currency_unique" ON "accounts" ("type","currency") WHERE "type" <> 'USER';
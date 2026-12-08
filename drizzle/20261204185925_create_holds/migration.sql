CREATE TABLE "holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
	"amount" numeric(36,8) NOT NULL,
	"released_amount" numeric(36,8) DEFAULT '0' NOT NULL,
	"captured_amount" numeric(36,8) DEFAULT '0' NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"reference" varchar(255),
	"description" varchar(255) NOT NULL,
	"created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "holds_status_check" CHECK ("status" in ('ACTIVE', 'CLOSED')),
	CONSTRAINT "holds_amount_positive_check" CHECK ("amount" > 0),
	CONSTRAINT "holds_released_amount_non_negative_check" CHECK ("released_amount" >= 0),
	CONSTRAINT "holds_captured_amount_non_negative_check" CHECK ("captured_amount" >= 0),
	CONSTRAINT "holds_total_within_amount_check" CHECK ("released_amount" + "captured_amount" <= "amount"),
	CONSTRAINT "holds_closed_consistency_check" CHECK (("status" = 'CLOSED') = ("released_amount" + "captured_amount" = "amount"))
);

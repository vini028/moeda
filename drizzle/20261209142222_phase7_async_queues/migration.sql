CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"event_type" varchar(64) NOT NULL,
	"aggregate_type" varchar(32) NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" varchar(255) NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamptz DEFAULT now() NOT NULL,
	"published_at" timestamptz,
	"last_error" varchar(2048),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_event_type_dedupe_key_unique" UNIQUE("event_type","dedupe_key"),
	CONSTRAINT "outbox_events_event_type_check" CHECK ("event_type" in ('mint.completed', 'burn.completed', 'transfer.completed', 'hold.created', 'hold.released', 'hold.captured', 'payout.completed', 'settlement.failed', 'reconciliation.failed', 'user.deletion_requested')),
	CONSTRAINT "outbox_events_aggregate_type_check" CHECK ("aggregate_type" in ('journal_entry', 'hold', 'settlement', 'reconciliation_run', 'user')),
	CONSTRAINT "outbox_events_status_check" CHECK ("status" in ('PENDING', 'PUBLISHED', 'FAILED')),
	CONSTRAINT "outbox_events_attempts_non_negative_check" CHECK ("attempts" >= 0),
	CONSTRAINT "outbox_events_published_at_check" CHECK (("status" = 'PUBLISHED' and "published_at" is not null) or ("status" <> 'PUBLISHED' and "published_at" is null))
);
--> statement-breakpoint
CREATE TABLE "reconciliation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"currency" varchar(16) NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"ok" boolean NOT NULL,
	"violations" jsonb DEFAULT '[]' NOT NULL,
	"started_at" timestamptz DEFAULT now() NOT NULL,
	"finished_at" timestamptz,
	"triggered_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	CONSTRAINT "reconciliation_runs_trigger_check" CHECK ("trigger" in ('SCHEDULE', 'MANUAL')),
	CONSTRAINT "reconciliation_runs_currency_check" CHECK ("currency" ~ '^[A-Z0-9]{2,16}$'),
	CONSTRAINT "reconciliation_runs_triggered_by_check" CHECK (("trigger" = 'MANUAL' and "triggered_by" is not null) or ("trigger" = 'SCHEDULE' and "triggered_by" is null))
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" varchar(16) NOT NULL,
	"journal_entry_id" uuid NOT NULL CONSTRAINT "settlements_journal_entry_id_unique" UNIQUE REFERENCES "journal_entries"("id") ON DELETE RESTRICT,
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
	"currency" varchar(16) NOT NULL,
	"amount" numeric(36,8) NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"external_reference" varchar(255),
	"last_error" varchar(2048),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"completed_at" timestamptz,
	CONSTRAINT "settlements_kind_check" CHECK ("kind" in ('MINT', 'BURN_PAYOUT')),
	CONSTRAINT "settlements_status_check" CHECK ("status" in ('PENDING', 'COMPLETED', 'FAILED')),
	CONSTRAINT "settlements_amount_positive_check" CHECK ("amount" > 0),
	CONSTRAINT "settlements_attempts_non_negative_check" CHECK ("attempts" >= 0),
	CONSTRAINT "settlements_completed_at_check" CHECK (("status" = 'COMPLETED' and "completed_at" is not null) or ("status" <> 'COMPLETED' and "completed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "user_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"type" varchar(64) NOT NULL,
	"payload" jsonb NOT NULL,
	"read_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"url" varchar(2048) NOT NULL,
	"secret" varchar(255) NOT NULL,
	"event_types" text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_endpoints_event_types_check" CHECK ("event_types" <@ ARRAY['mint.completed', 'burn.completed', 'transfer.completed', 'hold.created', 'hold.released', 'hold.captured', 'payout.completed', 'settlement.failed', 'reconciliation.failed', 'user.deletion_requested']::text[]),
	CONSTRAINT "webhook_endpoints_event_types_non_empty_check" CHECK (array_length("event_types", 1) >= 1),
	CONSTRAINT "webhook_endpoints_url_check" CHECK ("url" ~* '^https?://')
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"endpoint_id" uuid NOT NULL REFERENCES "webhook_endpoints"("id") ON DELETE RESTRICT,
	"event_id" uuid NOT NULL REFERENCES "outbox_events"("id") ON DELETE RESTRICT,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_status_code" integer,
	"last_error" varchar(2048),
	"delivered_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_deliveries_endpoint_event_unique" UNIQUE("endpoint_id","event_id"),
	CONSTRAINT "webhook_deliveries_status_check" CHECK ("status" in ('PENDING', 'DELIVERED', 'FAILED')),
	CONSTRAINT "webhook_deliveries_attempts_non_negative_check" CHECK ("attempts" >= 0),
	CONSTRAINT "webhook_deliveries_delivered_at_check" CHECK (("status" = 'DELIVERED' and "delivered_at" is not null) or ("status" <> 'DELIVERED' and "delivered_at" is null))
);
--> statement-breakpoint
CREATE INDEX "outbox_events_pending_idx" ON "outbox_events" ("status","available_at");--> statement-breakpoint
CREATE INDEX "reconciliation_runs_currency_started_idx" ON "reconciliation_runs" ("currency","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_notifications_event_unique" ON "user_notifications" ("user_id","type",("payload" ->> 'eventId'));--> statement-breakpoint
CREATE INDEX "user_notifications_user_created_idx" ON "user_notifications" ("user_id","created_at");

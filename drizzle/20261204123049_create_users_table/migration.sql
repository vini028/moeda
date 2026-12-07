CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL UNIQUE,
	"password_hash" varchar(255) NOT NULL,
	"password_changed_at" timestamptz DEFAULT now() NOT NULL,
	"role" varchar(16) DEFAULT 'client' NOT NULL,
	"status" varchar(20) DEFAULT 'ACTIVE' NOT NULL,
	"deletion_scheduled_at" timestamptz,
	"deleted_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "users_role_check" CHECK ("role" in ('admin', 'client')),
	CONSTRAINT "users_status_check" CHECK ("status" in ('ACTIVE', 'DISABLED', 'PENDING_DELETION', 'DELETED')),
	CONSTRAINT "users_deletion_schedule_check" CHECK (("status" = 'PENDING_DELETION' AND "deletion_scheduled_at" is not null) or ("status" <> 'PENDING_DELETION' AND "deletion_scheduled_at" is null)),
	CONSTRAINT "users_deleted_at_check" CHECK (("status" = 'DELETED' AND "deleted_at" is not null) or ("status" <> 'DELETED' AND "deleted_at" is null))
);

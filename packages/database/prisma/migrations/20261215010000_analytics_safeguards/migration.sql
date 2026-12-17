-- CreateEnum
CREATE TYPE "Moderation" AS ENUM ('CLEAR', 'QUARANTINED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "ReviewAction" AS ENUM ('QUARANTINE', 'DISABLE', 'RESTORE', 'DISMISS');

-- AlterTable
ALTER TABLE "links" ADD COLUMN     "moderation" "Moderation" NOT NULL DEFAULT 'CLEAR';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "display_name" TEXT;

-- CreateTable
CREATE TABLE "daily_stats" (
    "link_id" UUID NOT NULL,
    "date_utc" DATE NOT NULL,
    "visit_count" INTEGER NOT NULL,

    CONSTRAINT "daily_stats_pkey" PRIMARY KEY ("link_id","date_utc")
);

-- CreateTable
CREATE TABLE "abuse_reports" (
    "id" UUID NOT NULL,
    "link_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "resolution" "ReviewAction",

    CONSTRAINT "abuse_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "resource_id" UUID NOT NULL,
    "action" "ReviewAction" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_stats_date_utc_idx" ON "daily_stats"("date_utc");

-- CreateIndex
CREATE INDEX "abuse_reports_link_id_resolved_at_idx" ON "abuse_reports"("link_id", "resolved_at");

-- CreateIndex
CREATE INDEX "abuse_reports_resolved_at_idx" ON "abuse_reports"("resolved_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "daily_stats" ADD CONSTRAINT "daily_stats_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abuse_reports" ADD CONSTRAINT "abuse_reports_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "LinkStatus" AS ENUM ('ACTIVE', 'DISABLED', 'RETIRED');

CREATE TABLE "users" (
    "id" UUID NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "links" (
    "id" UUID NOT NULL PRIMARY KEY,
    "user_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "destination_url" TEXT NOT NULL,
    "status" "LinkStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE "qr_codes" (
    "id" UUID NOT NULL PRIMARY KEY,
    "link_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "design_config" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "links_slug_key" ON "links"("slug");
CREATE INDEX "links_user_id_idx" ON "links"("user_id");
CREATE UNIQUE INDEX "qr_codes_link_id_key" ON "qr_codes"("link_id");

ALTER TABLE "links" ADD CONSTRAINT "links_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "qr_codes" ADD CONSTRAINT "qr_codes_link_id_fkey"
    FOREIGN KEY ("link_id") REFERENCES "links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

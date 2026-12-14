-- Backfill any existing rows with unique placeholder values before enforcing NOT NULL and UNIQUE
UPDATE "Doctor"
SET
    "registrationNumber" = COALESCE("registrationNumber", 'PENDING-' || "id"::text),
    "contactEmail" = COALESCE("contactEmail", 'doctor-' || "id"::text || '@placeholder.local'),
    "contactNumber" = COALESCE("contactNumber", LPAD("id"::text, 10, '0'))
WHERE "registrationNumber" IS NULL
   OR "contactEmail" IS NULL
   OR "contactNumber" IS NULL;

-- AlterTable
ALTER TABLE "Doctor"
    ALTER COLUMN "registrationNumber" SET NOT NULL,
    ALTER COLUMN "contactEmail" SET NOT NULL,
    ALTER COLUMN "contactNumber" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_contactEmail_key" ON "Doctor"("contactEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_contactNumber_key" ON "Doctor"("contactNumber");

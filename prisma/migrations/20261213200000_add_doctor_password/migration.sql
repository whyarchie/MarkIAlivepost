-- AlterTable
ALTER TABLE "Doctor" ADD COLUMN "password" TEXT;

-- Backfill existing doctors with an unusable locked hash until a password is set
UPDATE "Doctor"
SET "password" = '!' || MD5(RANDOM()::text || "id"::text)
WHERE "password" IS NULL;

-- Make password required
ALTER TABLE "Doctor" ALTER COLUMN "password" SET NOT NULL;

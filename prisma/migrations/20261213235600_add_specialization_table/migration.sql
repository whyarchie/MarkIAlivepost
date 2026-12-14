-- CreateTable
CREATE TABLE "Specialization" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Specialization_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Specialization_name_key" ON "Specialization"("name");

-- AlterTable: add nullable specializationId first so existing rows (if any) can backfill
ALTER TABLE "Doctor" ADD COLUMN "specializationId" INTEGER;

-- Backfill any existing Doctor.specialization strings into Specialization rows
INSERT INTO "Specialization" ("name", "updatedAt")
SELECT DISTINCT TRIM("specialization"), CURRENT_TIMESTAMP
FROM "Doctor"
WHERE "specialization" IS NOT NULL AND TRIM("specialization") <> ''
ON CONFLICT ("name") DO NOTHING;

UPDATE "Doctor" AS d
SET "specializationId" = s."id"
FROM "Specialization" AS s
WHERE TRIM(d."specialization") = s."name"
  AND d."specializationId" IS NULL;

-- Make foreign key column required and drop old text column
ALTER TABLE "Doctor" ALTER COLUMN "specializationId" SET NOT NULL;
ALTER TABLE "Doctor" DROP COLUMN "specialization";

-- AddForeignKey
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_specializationId_fkey" FOREIGN KEY ("specializationId") REFERENCES "Specialization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

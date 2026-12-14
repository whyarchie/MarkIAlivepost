-- CreateEnum
CREATE TYPE "DoctorEducation" AS ENUM ('MBBS', 'MD', 'MS', 'DM', 'MCH', 'DNB', 'BDS', 'MDS', 'BAMS', 'BHMS', 'BUMS', 'BPT', 'MPT', 'PHD', 'DIPLOMA', 'FELLOWSHIP', 'OTHER');

-- AlterTable
ALTER TABLE "Doctor"
    ADD COLUMN "yoe" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "about" TEXT,
    ADD COLUMN "education" "DoctorEducation"[] NOT NULL DEFAULT ARRAY['MBBS']::"DoctorEducation"[],
    ADD COLUMN "specialization" TEXT NOT NULL DEFAULT 'General Medicine',
    ADD COLUMN "gender" "Gender" NOT NULL DEFAULT 'OTHER',
    ADD COLUMN "registrationNumber" TEXT,
    ADD COLUMN "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "consultationFee" INTEGER,
    ADD COLUMN "contactEmail" TEXT,
    ADD COLUMN "contactNumber" TEXT;

-- Remove temporary backfill defaults so future inserts must provide explicit values
ALTER TABLE "Doctor"
    ALTER COLUMN "yoe" DROP DEFAULT,
    ALTER COLUMN "education" DROP DEFAULT,
    ALTER COLUMN "specialization" DROP DEFAULT,
    ALTER COLUMN "gender" DROP DEFAULT;

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_registrationNumber_key" ON "Doctor"("registrationNumber");

-- CreateTable
CREATE TABLE "_DoctorToHospital" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_DoctorToHospital_AB_pkey" PRIMARY KEY ("A","B")
);

-- Backfill existing Doctor -> Hospital links before dropping Doctor.hospitalId
INSERT INTO "_DoctorToHospital" ("A", "B")
SELECT "id", "hospitalId" FROM "Doctor"
WHERE "hospitalId" IS NOT NULL
ON CONFLICT ("A", "B") DO NOTHING;

-- CreateIndex
CREATE INDEX "_DoctorToHospital_B_index" ON "_DoctorToHospital"("B");

-- AddForeignKey
ALTER TABLE "_DoctorToHospital" ADD CONSTRAINT "_DoctorToHospital_A_fkey" FOREIGN KEY ("A") REFERENCES "Doctor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DoctorToHospital" ADD CONSTRAINT "_DoctorToHospital_B_fkey" FOREIGN KEY ("B") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- DropForeignKey
ALTER TABLE "Doctor" DROP CONSTRAINT "Doctor_hospitalId_fkey";

-- AlterTable
ALTER TABLE "Doctor" DROP COLUMN "hospitalId";

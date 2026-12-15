-- AlterTable
ALTER TABLE "DoctorVideo" ADD COLUMN "hospitalId" INTEGER;

-- CreateIndex
CREATE INDEX "DoctorVideo_hospitalId_idx" ON "DoctorVideo"("hospitalId");

-- AddForeignKey
ALTER TABLE "DoctorVideo" ADD CONSTRAINT "DoctorVideo_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;

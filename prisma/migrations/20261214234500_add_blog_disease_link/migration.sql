-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN "diseaseId" INTEGER;

-- CreateIndex
CREATE INDEX "BlogPost_diseaseId_idx" ON "BlogPost"("diseaseId");

-- AddForeignKey
ALTER TABLE "BlogPost" ADD CONSTRAINT "BlogPost_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "Disease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

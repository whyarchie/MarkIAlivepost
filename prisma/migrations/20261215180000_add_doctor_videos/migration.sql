-- CreateEnum
CREATE TYPE "DoctorVideoSource" AS ENUM ('UPLOAD', 'LINK');

-- CreateEnum
CREATE TYPE "DoctorVideoAuthorRole" AS ENUM ('ADMIN', 'HOSPITAL', 'DOCTOR');

-- CreateEnum
CREATE TYPE "DoctorVideoUploadStatus" AS ENUM ('PENDING', 'UPLOADED');

-- CreateTable
CREATE TABLE "DoctorVideo" (
    "id" SERIAL NOT NULL,
    "doctorId" INTEGER NOT NULL,
    "diseaseId" INTEGER,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "topic" TEXT,
    "sourceType" "DoctorVideoSource" NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "thumbnailUrl" TEXT,
    "durationSec" INTEGER,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "uploadedByRole" "DoctorVideoAuthorRole" NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DoctorVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorVideoFile" (
    "id" TEXT NOT NULL,
    "doctorId" INTEGER NOT NULL,
    "doctorVideoId" INTEGER,
    "uploadedByRole" "DoctorVideoAuthorRole" NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "status" "DoctorVideoUploadStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorVideoFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DoctorVideo_doctorId_published_createdAt_idx" ON "DoctorVideo"("doctorId", "published", "createdAt");

-- CreateIndex
CREATE INDEX "DoctorVideo_diseaseId_idx" ON "DoctorVideo"("diseaseId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorVideoFile_doctorVideoId_key" ON "DoctorVideoFile"("doctorVideoId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorVideoFile_storageKey_key" ON "DoctorVideoFile"("storageKey");

-- CreateIndex
CREATE INDEX "DoctorVideoFile_doctorId_idx" ON "DoctorVideoFile"("doctorId");

-- CreateIndex
CREATE INDEX "DoctorVideoFile_status_expiresAt_idx" ON "DoctorVideoFile"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "DoctorVideo" ADD CONSTRAINT "DoctorVideo_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorVideo" ADD CONSTRAINT "DoctorVideo_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "Disease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorVideoFile" ADD CONSTRAINT "DoctorVideoFile_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorVideoFile" ADD CONSTRAINT "DoctorVideoFile_doctorVideoId_fkey" FOREIGN KEY ("doctorVideoId") REFERENCES "DoctorVideo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

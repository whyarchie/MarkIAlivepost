-- CreateEnum
CREATE TYPE "ProfileMediaScope" AS ENUM ('DOCTOR_AVATAR', 'HOSPITAL_LOGO', 'HOSPITAL_GALLERY');

-- CreateEnum
CREATE TYPE "ProfileMediaStatus" AS ENUM ('PENDING', 'UPLOADED');

-- AlterTable
ALTER TABLE "Hospital" ADD COLUMN "logoUrl" TEXT,
ADD COLUMN "facilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "images" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Doctor" ADD COLUMN "profileImage" TEXT;

-- CreateTable
CREATE TABLE "ProfileMediaFile" (
    "id" TEXT NOT NULL,
    "scope" "ProfileMediaScope" NOT NULL,
    "ownerId" INTEGER,
    "uploadedByRole" "BlogAuthorRole" NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "status" "ProfileMediaStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProfileMediaFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProfileMediaFile_storageKey_key" ON "ProfileMediaFile"("storageKey");

-- CreateIndex
CREATE INDEX "ProfileMediaFile_scope_ownerId_idx" ON "ProfileMediaFile"("scope", "ownerId");

-- CreateIndex
CREATE INDEX "ProfileMediaFile_status_expiresAt_idx" ON "ProfileMediaFile"("status", "expiresAt");

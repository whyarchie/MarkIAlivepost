-- CreateEnum
CREATE TYPE "BlogAuthorRole" AS ENUM ('ADMIN', 'HOSPITAL', 'DOCTOR');

-- CreateEnum
CREATE TYPE "BlogImageStatus" AS ENUM ('PENDING', 'UPLOADED');

-- CreateTable
CREATE TABLE "BlogPost" (
    "id" SERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT true,
    "publishedAt" TIMESTAMP(3),
    "doctorId" INTEGER,
    "hospitalId" INTEGER,
    "authorRole" "BlogAuthorRole" NOT NULL,
    "authorId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BlogPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlogImage" (
    "id" TEXT NOT NULL,
    "blogPostId" INTEGER,
    "uploadedByRole" "BlogAuthorRole" NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "status" "BlogImageStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlogImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BlogPost_slug_key" ON "BlogPost"("slug");

-- CreateIndex
CREATE INDEX "BlogPost_published_publishedAt_id_idx" ON "BlogPost"("published", "publishedAt", "id");

-- CreateIndex
CREATE INDEX "BlogPost_doctorId_idx" ON "BlogPost"("doctorId");

-- CreateIndex
CREATE INDEX "BlogPost_hospitalId_idx" ON "BlogPost"("hospitalId");

-- CreateIndex
CREATE INDEX "BlogPost_authorRole_authorId_idx" ON "BlogPost"("authorRole", "authorId");

-- CreateIndex
CREATE UNIQUE INDEX "BlogImage_storageKey_key" ON "BlogImage"("storageKey");

-- CreateIndex
CREATE INDEX "BlogImage_blogPostId_idx" ON "BlogImage"("blogPostId");

-- CreateIndex
CREATE INDEX "BlogImage_status_expiresAt_idx" ON "BlogImage"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "BlogPost" ADD CONSTRAINT "BlogPost_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlogPost" ADD CONSTRAINT "BlogPost_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlogImage" ADD CONSTRAINT "BlogImage_blogPostId_fkey" FOREIGN KEY ("blogPostId") REFERENCES "BlogPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

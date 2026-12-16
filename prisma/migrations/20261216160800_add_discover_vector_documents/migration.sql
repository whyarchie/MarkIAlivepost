-- Enable the pgvector extension so PostgreSQL supports the `vector(1536)` data type
-- and vector distance operators like `<=>` (cosine distance).
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "DiscoverEntityType" AS ENUM ('HOSPITAL', 'DOCTOR', 'BLOG_POST');

-- CreateTable
CREATE TABLE "DiscoverVectorDocument" (
    "id" SERIAL NOT NULL,
    "entityType" "DiscoverEntityType" NOT NULL,
    "entityId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "cityHint" TEXT,
    "documentText" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "embedding" vector(1536),
    "lastIndexedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscoverVectorDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DiscoverVectorDocument_entityType_entityId_key" ON "DiscoverVectorDocument"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "DiscoverVectorDocument_entityType_idx" ON "DiscoverVectorDocument"("entityType");

-- CreateIndex (approximate nearest-neighbor index for cosine distance `<=>`)
CREATE INDEX "DiscoverVectorDocument_embedding_idx" ON "DiscoverVectorDocument"
USING hnsw ("embedding" vector_cosine_ops);

import type { DiscoverDocumentPayload } from "./discover.document.ts";
import { formatVectorLiteral } from "./discover.embeddings.ts";

export type RawSqlClient = {
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
};

async function getDefaultClient(): Promise<RawSqlClient> {
  const mod = await import("../../config/prisma.ts");
  return mod.default;
}

/**
 * Inserts or updates a document and its 1536-dim pgvector embedding using
 * Prisma's parameterized tagged-template `$executeRaw`.
 */
export async function upsertDiscoverVectorDocument(
  document: DiscoverDocumentPayload,
  embedding: number[],
  db?: RawSqlClient,
): Promise<number> {
  const vectorLiteral = formatVectorLiteral(embedding);
  const client = db ?? (await getDefaultClient());

  return client.$executeRaw`
    INSERT INTO "DiscoverVectorDocument" (
      "entityType",
      "entityId",
      "title",
      "cityHint",
      "documentText",
      "contentHash",
      "embedding",
      "lastIndexedAt"
    )
    VALUES (
      ${document.entityType}::"DiscoverEntityType",
      ${document.entityId},
      ${document.title},
      ${document.cityHint},
      ${document.documentText},
      ${document.contentHash},
      ${vectorLiteral}::vector,
      NOW()
    )
    ON CONFLICT ("entityType", "entityId")
    DO UPDATE SET
      "title" = EXCLUDED."title",
      "cityHint" = EXCLUDED."cityHint",
      "documentText" = EXCLUDED."documentText",
      "contentHash" = EXCLUDED."contentHash",
      "embedding" = EXCLUDED."embedding",
      "lastIndexedAt" = NOW()
  `;
}

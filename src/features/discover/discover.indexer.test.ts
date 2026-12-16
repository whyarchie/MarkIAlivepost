import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBlogSearchDocument,
  type DiscoverDocumentPayload,
} from "./discover.document.ts";
import { EMBEDDING_DIMENSIONS } from "./discover.embeddings.ts";
import {
  syncDiscoverVectorIndex,
  type DiscoverIndexerDb,
  type ExistingVectorRow,
} from "./discover.indexer.ts";

function fakeVector(seed = 0.01): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, () => seed);
}

function createFakeDb(options: {
  blogs?: Array<{
    id: number;
    title: string;
    summary: string;
    content: string;
    disease: { name: string; type: "CHRONIC" | "ACUTE"; description: string | null } | null;
    doctor: {
      name: string;
      username: string;
      yoe: number;
      specialization: { name: string } | null;
    } | null;
    hospital: { name: string; address: string } | null;
  }>;
  existing?: ExistingVectorRow[];
}) {
  const deleteCalls: Array<unknown> = [];

  const db: DiscoverIndexerDb = {
    async $executeRaw() {
      return 1;
    },
    async $queryRaw<T>() {
      return (options.existing ?? []) as T;
    },
    blogPost: {
      async findMany() {
        return options.blogs ?? [];
      },
    },
    hospital: {
      async findMany() {
        return [];
      },
    },
    doctor: {
      async findMany() {
        return [];
      },
    },
    patientCondition: {
      async groupBy() {
        return [];
      },
    },
    disease: {
      async findMany() {
        return [];
      },
    },
    discoverVectorDocument: {
      async deleteMany(args) {
        deleteCalls.push(args);
        const typed = args as { where: { entityId: { in: number[] } } };
        return { count: typed.where.entityId.in.length };
      },
    },
  };

  return { db, deleteCalls };
}

describe("discover indexer", () => {
  test("skips unchanged documents, embeds new/changed ones, and prunes stale rows", async () => {
    const unchangedBlog = {
      id: 1,
      title: "Unchanged Recovery Story",
      summary: "Summary 1",
      content: "<p>Already indexed</p>",
      disease: null,
      doctor: null,
      hospital: { name: "Care Hosp", address: "Delhi" },
    };
    const newBlog = {
      id: 2,
      title: "New Diabetes Recovery Story",
      summary: "Summary 2",
      content: "<p>Fresh story</p>",
      disease: { name: "Diabetes", type: "CHRONIC" as const, description: null },
      doctor: {
        name: "Dr. Rao",
        username: "dr.rao",
        yoe: 10,
        specialization: { name: "Endocrinology" },
      },
      hospital: { name: "Apollo Delhi", address: "New Delhi" },
    };

    const unchangedDoc = buildBlogSearchDocument(unchangedBlog);

    const { db, deleteCalls } = createFakeDb({
      blogs: [unchangedBlog, newBlog],
      existing: [
        {
          entityType: "BLOG_POST",
          entityId: 1,
          contentHash: unchangedDoc.contentHash,
          hasEmbedding: true,
        },
        {
          entityType: "BLOG_POST",
          entityId: 99,
          contentHash: "stale-hash",
          hasEmbedding: true,
        },
      ],
    });

    const embeddedTitles: string[] = [];
    const upsertedDocs: DiscoverDocumentPayload[] = [];

    const result = await syncDiscoverVectorIndex({
      db,
      embed: async (text) => {
        embeddedTitles.push(text);
        return fakeVector();
      },
      upsert: async (doc) => {
        upsertedDocs.push(doc);
        return 1;
      },
    });

    assert.deepEqual(result, {
      totalDocuments: 2,
      indexed: 1,
      skipped: 1,
      deleted: 1,
      failed: 0,
    });
    assert.equal(embeddedTitles.length, 1);
    assert.equal(upsertedDocs.length, 1);
    assert.equal(upsertedDocs[0]?.entityId, 2);
    assert.equal(deleteCalls.length, 1);
  });

  test("continues indexing remaining documents when one embedding call fails", async () => {
    const { db } = createFakeDb({
      blogs: [
        {
          id: 10,
          title: "Failing Blog",
          summary: "S1",
          content: "<p>First</p>",
          disease: null,
          doctor: null,
          hospital: null,
        },
        {
          id: 11,
          title: "Succeeding Blog",
          summary: "S2",
          content: "<p>Second</p>",
          disease: null,
          doctor: null,
          hospital: null,
        },
      ],
    });

    const warnings: unknown[] = [];
    const upsertedIds: number[] = [];

    const result = await syncDiscoverVectorIndex({
      db,
      embed: async (text) => {
        if (text.includes("Failing Blog")) {
          throw new Error("Simulated OpenRouter 502");
        }
        return fakeVector();
      },
      upsert: async (doc) => {
        upsertedIds.push(doc.entityId);
        return 1;
      },
      logger: {
        log: () => {},
        warn: (...args) => warnings.push(args),
        error: () => {},
      },
    });

    assert.deepEqual(result, {
      totalDocuments: 2,
      indexed: 1,
      skipped: 0,
      deleted: 0,
      failed: 1,
    });
    assert.deepEqual(upsertedIds, [11]);
    assert.equal(warnings.length, 1);
  });
});

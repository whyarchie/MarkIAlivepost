import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  EMBEDDING_DIMENSIONS,
  formatVectorLiteral,
  generateEmbedding,
  validateEmbeddingVector,
  type FetchLike,
} from "./discover.embeddings.ts";
import { upsertDiscoverVectorDocument } from "./discover.vectorStore.ts";
import { buildBlogSearchDocument } from "./discover.document.ts";

function makeVector(fill = 0.01): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) =>
    Number((fill + i * 0.0001).toFixed(6)),
  );
}

describe("discover embeddings & vector formatting", () => {
  test("validateEmbeddingVector accepts 1536 finite numbers and rejects invalid dimensions or NaN", () => {
    const valid = makeVector();
    assert.equal(validateEmbeddingVector(valid).length, EMBEDDING_DIMENSIONS);

    assert.throws(
      () => validateEmbeddingVector([0.1, 0.2, 0.3]),
      /expected 1536, got 3/,
    );

    const withNaN = makeVector();
    withNaN[10] = Number.NaN;
    assert.throws(
      () => validateEmbeddingVector(withNaN),
      /non-finite embedding value at index 10/,
    );
  });

  test("formatVectorLiteral produces pgvector text format [v1,v2,...]", () => {
    const vec = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.5);
    const literal = formatVectorLiteral(vec);
    assert.equal(literal.startsWith("[0.5,0.5,"), true);
    assert.equal(literal.endsWith(",0.5]"), true);
  });

  test("generateEmbedding rejects blank text and missing API key", async () => {
    await assert.rejects(
      () => generateEmbedding("   ", { apiKey: "test-key" }),
      /empty text/i,
    );

    const originalKey = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      await assert.rejects(
        () => generateEmbedding("diabetes recovery", { apiKey: "" }),
        /OPENROUTER_API_KEY missing/,
      );
    } finally {
      if (originalKey !== undefined) {
        process.env.OPENROUTER_API_KEY = originalKey;
      }
    }
  });

  test("generateEmbedding calls OpenRouter embeddings endpoint and validates 1536 floats", async () => {
    const expectedVec = makeVector(0.02);
    let capturedUrl = "";
    let capturedBody = "";

    const mockFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          data: [{ embedding: expectedVec }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const result = await generateEmbedding("Type 2 diabetes cured in Delhi", {
      apiKey: "sk-or-test",
      model: "openai/text-embedding-3-small",
      fetchImpl: mockFetch,
    });

    assert.equal(capturedUrl, "https://openrouter.ai/api/v1/embeddings");
    assert.deepEqual(JSON.parse(capturedBody), {
      model: "openai/text-embedding-3-small",
      input: "Type 2 diabetes cured in Delhi",
    });
    assert.deepEqual(result, expectedVec);
  });

  test("generateEmbedding throws 502 AppError on upstream API failure", async () => {
    const mockFetch: FetchLike = async () =>
      new Response("rate limited", { status: 429 });

    await assert.rejects(
      () =>
        generateEmbedding("asthma recovery", {
          apiKey: "sk-or-test",
          fetchImpl: mockFetch,
        }),
      /Embeddings request failed \(429\)/,
    );
  });

  test("upsertDiscoverVectorDocument passes parameterized values to $executeRaw", async () => {
    const doc = buildBlogSearchDocument({
      id: 15,
      title: "Asthma Recovery Story",
      summary: "Breathing improved",
      content: "<p>Full recovery</p>",
      hospital: { name: "Care Hospital", address: "Pune" },
    });
    const vec = makeVector();

    let capturedStrings: readonly string[] = [];
    let capturedValues: unknown[] = [];

    const fakeDb = {
      async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        capturedStrings = strings;
        capturedValues = values;
        return 1;
      },
    };

    const affected = await upsertDiscoverVectorDocument(doc, vec, fakeDb);

    assert.equal(affected, 1);
    assert.match(capturedStrings.join("?"), /INSERT INTO "DiscoverVectorDocument"/);
    assert.match(capturedStrings.join("?"), /::vector/);
    assert.equal(capturedValues[0], "BLOG_POST");
    assert.equal(capturedValues[1], 15);
    assert.equal(capturedValues[2], "Asthma Recovery Story");
    assert.equal(capturedValues[3], "Pune");
    assert.equal(capturedValues[4], doc.documentText);
    assert.equal(capturedValues[5], doc.contentHash);
    assert.equal(capturedValues[6], formatVectorLiteral(vec));
  });
});

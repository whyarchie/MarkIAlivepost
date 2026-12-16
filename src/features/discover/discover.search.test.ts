import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { EMBEDDING_DIMENSIONS } from "./discover.embeddings.ts";
import {
  escapeLikePattern,
  resolveAllowedEntityTypes,
  searchDiscoverCandidates,
  type DiscoverSearchDb,
  type VectorSearchMatch,
} from "./discover.search.ts";

function fakeVector(seed = 0.02): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, () => seed);
}

describe("discover vector search & hydration", () => {
  test("resolveAllowedEntityTypes always includes BLOG_POST so recovery stories power all tabs", () => {
    assert.deepEqual(resolveAllowedEntityTypes("ALL"), [
      "BLOG_POST",
      "HOSPITAL",
      "DOCTOR",
    ]);
    assert.deepEqual(resolveAllowedEntityTypes("HOSPITALS"), [
      "BLOG_POST",
      "HOSPITAL",
    ]);
    assert.deepEqual(resolveAllowedEntityTypes("DOCTORS"), [
      "BLOG_POST",
      "DOCTOR",
    ]);
  });

  test("escapeLikePattern escapes %, _, and \\ safely", () => {
    assert.equal(escapeLikePattern("New_Delhi%100\\"), "New\\_Delhi\\%100\\\\");
  });

  test("hydrates hospital & doctor from matched BLOG_POST, merges duplicates, and attaches live cured counts", async () => {
    const matches: VectorSearchMatch[] = [
      {
        entityType: "BLOG_POST",
        entityId: 42,
        title: "Type 2 Diabetes Reversal Story",
        cityHint: "New Delhi",
        similarity: 0.89123,
      },
      {
        entityType: "HOSPITAL",
        entityId: 4,
        title: "Apollo Care Delhi",
        cityHint: "New Delhi",
        similarity: 0.78,
      },
    ];

    const hospital4 = {
      id: 4,
      name: "Apollo Care Delhi",
      userId: "apollo_delhi",
      address: "Sarita Vihar, New Delhi",
      helplineNumber: "011-12345678",
      logoUrl: "https://cdn.example.com/apollo.png",
      facilities: ["Endocrinology", "24/7 Lab"],
    };

    const doctor9 = {
      id: 9,
      name: "Dr. Ananya Sharma",
      username: "dr.sharma",
      yoe: 12,
      profileImage: null,
      consultationFee: 800,
      languages: ["English", "Hindi"],
      specialization: { id: 2, name: "Endocrinology" },
      hospitals: [hospital4],
    };

    const fakeDb: DiscoverSearchDb = {
      async $queryRaw<T>() {
        return matches as T;
      },
      blogPost: {
        async findMany() {
          return [
            {
              id: 42,
              slug: "diabetes-reversal-delhi",
              title: "Type 2 Diabetes Reversal Story",
              summary: "Patient achieved normal HbA1c in 6 months.",
              disease: {
                id: 3,
                name: "Diabetes Mellitus Type 2",
                type: "CHRONIC",
              },
              doctor: doctor9,
              hospital: hospital4,
            },
          ];
        },
      },
      hospital: {
        async findMany() {
          return [hospital4];
        },
      },
      doctor: {
        async findMany() {
          return [];
        },
      },
      patientCondition: {
        async groupBy(args) {
          const typed = args as { by: string[] };
          if (typed.by.includes("hospitalId")) {
            return [
              {
                hospitalId: 4,
                diseaseId: 3,
                status: "RECOVERED",
                _count: { id: 14 },
              },
              {
                hospitalId: 4,
                diseaseId: 3,
                status: "STABLE",
                _count: { id: 4 },
              },
            ];
          }
          return [
            {
              doctorId: 9,
              diseaseId: 3,
              status: "RECOVERED",
              _count: { id: 10 },
            },
          ];
        },
      },
      disease: {
        async findMany() {
          return [{ id: 3, name: "Diabetes Mellitus Type 2", type: "CHRONIC" }];
        },
      },
    };

    const embeddedQueries: string[] = [];
    const result = await searchDiscoverCandidates(
      {
        query: "high blood sugar and neuropathy for 3 years",
        city: "Delhi",
        type: "ALL",
      },
      {
        db: fakeDb,
        embed: async (text) => {
          embeddedQueries.push(text);
          return fakeVector();
        },
      },
    );

    assert.equal(embeddedQueries[0], "high blood sugar and neuropathy for 3 years\nPreferred location: Delhi");
    assert.equal(result.hospitals.length, 1);
    assert.equal(result.hospitals[0]?.id, 4);
    assert.equal(result.hospitals[0]?.similarity, 0.8912);
    assert.equal(result.hospitals[0]?.matchedBlogs.length, 1);
    assert.equal(result.hospitals[0]?.matchedBlogs[0]?.slug, "diabetes-reversal-delhi");
    assert.deepEqual(result.hospitals[0]?.curedConditions, [
      {
        name: "Diabetes Mellitus Type 2",
        type: "CHRONIC",
        curedCount: 14,
        totalCount: 18,
      },
    ]);

    assert.equal(result.doctors.length, 1);
    assert.equal(result.doctors[0]?.username, "dr.sharma");
    assert.equal(result.doctors[0]?.similarity, 0.8912);
    assert.equal(result.doctors[0]?.matchedBlogs[0]?.id, 42);
    assert.deepEqual(result.doctors[0]?.curedConditions, [
      {
        name: "Diabetes Mellitus Type 2",
        type: "CHRONIC",
        curedCount: 10,
        totalCount: 10,
      },
    ]);

    assert.equal(result.matchedStories.length, 1);
  });

  test("respects type='HOSPITALS' filter and falls back to doctor's affiliated hospital when blog.hospital is null", async () => {
    const affiliatedHospital = {
      id: 8,
      name: "Fortis Ortho",
      userId: "fortis_ortho",
      address: "Noida",
      helplineNumber: "0120-999999",
      logoUrl: null,
      facilities: ["Joint Replacement"],
    };

    const fakeDb: DiscoverSearchDb = {
      async $queryRaw<T>() {
        return [
          {
            entityType: "BLOG_POST",
            entityId: 55,
            title: "Knee Pain Recovery",
            cityHint: "Noida",
            similarity: 0.82,
          },
        ] as T;
      },
      blogPost: {
        async findMany() {
          return [
            {
              id: 55,
              slug: "knee-recovery",
              title: "Knee Pain Recovery",
              summary: "Walked within 3 weeks",
              disease: null,
              doctor: {
                id: 12,
                name: "Dr. Mehta",
                username: "dr.mehta",
                yoe: 15,
                profileImage: null,
                consultationFee: 1000,
                languages: ["English"],
                specialization: { id: 5, name: "Orthopedics" },
                hospitals: [affiliatedHospital],
              },
              hospital: null,
            },
          ];
        },
      },
      hospital: { async findMany() { return []; } },
      doctor: { async findMany() { return []; } },
      patientCondition: { async groupBy() { return []; } },
      disease: { async findMany() { return []; } },
    };

    const result = await searchDiscoverCandidates(
      { query: "severe knee pain", type: "HOSPITALS" },
      { db: fakeDb, embed: async () => fakeVector() },
    );

    assert.equal(result.hospitals.length, 1);
    assert.equal(result.hospitals[0]?.id, 8);
    assert.equal(result.doctors.length, 0);
  });

  test("rejects blank query with 400 AppError", async () => {
    await assert.rejects(
      () => searchDiscoverCandidates({ query: "   " }),
      /Search query cannot be empty/,
    );
  });
});

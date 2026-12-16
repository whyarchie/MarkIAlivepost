import {
  buildBlogSearchDocument,
  buildDoctorSearchDocument,
  buildHospitalSearchDocument,
  type DiscoverDocumentPayload,
  type DiscoverEntityTypeValue,
  type TreatedConditionSummary,
} from "./discover.document.ts";
import { generateEmbedding } from "./discover.embeddings.ts";
import {
  upsertDiscoverVectorDocument,
  type RawSqlClient,
} from "./discover.vectorStore.ts";

export type ExistingVectorRow = {
  entityType: DiscoverEntityTypeValue;
  entityId: number;
  contentHash: string;
  hasEmbedding: boolean;
};

export type SyncDiscoverIndexResult = {
  totalDocuments: number;
  indexed: number;
  skipped: number;
  deleted: number;
  failed: number;
};

type DiseaseRecord = {
  id: number;
  name: string;
  type: "CHRONIC" | "ACUTE";
};

type ConditionGroupRow = {
  hospitalId?: number | null;
  doctorId?: number | null;
  diseaseId: number;
  status: "STABLE" | "CRITICAL" | "RECOVERED";
  _count: { id: number };
};

export type DiscoverIndexerDb = RawSqlClient & {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  blogPost: {
    findMany(args: unknown): Promise<
      Array<{
        id: number;
        title: string;
        summary: string;
        content: string;
        disease: {
          name: string;
          type: "CHRONIC" | "ACUTE";
          description: string | null;
        } | null;
        doctor: {
          name: string;
          username: string;
          yoe: number;
          specialization: { name: string } | null;
        } | null;
        hospital: {
          name: string;
          address: string;
        } | null;
      }>
    >;
  };
  hospital: {
    findMany(args: unknown): Promise<
      Array<{
        id: number;
        name: string;
        address: string;
        facilities: string[];
        doctor: Array<{
          name: string;
          yoe: number;
          specialization: { name: string } | null;
        }>;
        blogPosts: Array<{
          title: string;
          summary: string;
          disease: { name: string } | null;
        }>;
        doctorVideos: Array<{
          title: string;
          topic: string | null;
          disease: { name: string } | null;
        }>;
      }>
    >;
  };
  doctor: {
    findMany(args: unknown): Promise<
      Array<{
        id: number;
        name: string;
        yoe: number;
        about: string | null;
        education: string[];
        languages: string[];
        specialization: {
          name: string;
          description: string | null;
        };
        hospitals: Array<{
          name: string;
          address: string;
        }>;
        blogPosts: Array<{
          title: string;
          summary: string;
          disease: { name: string } | null;
        }>;
        videos: Array<{
          title: string;
          topic: string | null;
          disease: { name: string } | null;
        }>;
      }>
    >;
  };
  patientCondition: {
    groupBy(args: unknown): Promise<ConditionGroupRow[]>;
  };
  disease: {
    findMany(args: unknown): Promise<DiseaseRecord[]>;
  };
  discoverVectorDocument: {
    deleteMany(args: unknown): Promise<{ count: number }>;
  };
};

export type SyncDiscoverIndexDeps = {
  db?: DiscoverIndexerDb;
  embed?: (text: string) => Promise<number[]>;
  upsert?: (doc: DiscoverDocumentPayload, embedding: number[], db?: RawSqlClient) => Promise<number>;
  logger?: Pick<Console, "log" | "warn" | "error">;
};

function makeEntityKey(entityType: DiscoverEntityTypeValue, entityId: number): string {
  return `${entityType}:${entityId}`;
}

function buildConditionMap(
  rows: ConditionGroupRow[],
  ownerField: "hospitalId" | "doctorId",
  diseasesById: Map<number, DiseaseRecord>,
): Map<number, TreatedConditionSummary[]> {
  const countsByOwner = new Map<
    number,
    Map<number, { curedCount: number; totalCount: number }>
  >();

  for (const row of rows) {
    const ownerId = row[ownerField];
    if (typeof ownerId !== "number") continue;

    let perDisease = countsByOwner.get(ownerId);
    if (!perDisease) {
      perDisease = new Map();
      countsByOwner.set(ownerId, perDisease);
    }

    const current = perDisease.get(row.diseaseId) ?? {
      curedCount: 0,
      totalCount: 0,
    };
    const count = row._count.id;
    current.totalCount += count;
    if (row.status === "RECOVERED") {
      current.curedCount += count;
    }
    perDisease.set(row.diseaseId, current);
  }

  const result = new Map<number, TreatedConditionSummary[]>();
  for (const [ownerId, perDisease] of countsByOwner.entries()) {
    const summaries: TreatedConditionSummary[] = [];
    for (const [diseaseId, counts] of perDisease.entries()) {
      const disease = diseasesById.get(diseaseId);
      if (!disease) continue;
      summaries.push({
        name: disease.name,
        type: disease.type,
        curedCount: counts.curedCount,
        totalCount: counts.totalCount,
      });
    }
    summaries.sort(
      (a, b) =>
        b.curedCount - a.curedCount ||
        b.totalCount - a.totalCount ||
        a.name.localeCompare(b.name),
    );
    result.set(ownerId, summaries);
  }

  return result;
}

async function loadAllDiscoverDocuments(
  db: DiscoverIndexerDb,
): Promise<DiscoverDocumentPayload[]> {
  const [blogs, hospitals, doctors, hospitalConditions, doctorConditions, diseases] =
    await Promise.all([
      db.blogPost.findMany({
        where: { published: true },
        select: {
          id: true,
          title: true,
          summary: true,
          content: true,
          disease: {
            select: { name: true, type: true, description: true },
          },
          doctor: {
            select: {
              name: true,
              username: true,
              yoe: true,
              specialization: { select: { name: true } },
            },
          },
          hospital: {
            select: { name: true, address: true },
          },
        },
        orderBy: { id: "asc" },
      }),
      db.hospital.findMany({
        select: {
          id: true,
          name: true,
          address: true,
          facilities: true,
          doctor: {
            select: {
              name: true,
              yoe: true,
              specialization: { select: { name: true } },
            },
            orderBy: [{ yoe: "desc" }, { name: "asc" }],
          },
          blogPosts: {
            where: { published: true },
            select: {
              title: true,
              summary: true,
              disease: { select: { name: true } },
            },
            orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
            take: 10,
          },
          doctorVideos: {
            where: { published: true },
            select: {
              title: true,
              topic: true,
              disease: { select: { name: true } },
            },
            orderBy: [{ createdAt: "desc" }],
            take: 12,
          },
        },
        orderBy: { id: "asc" },
      }),
      db.doctor.findMany({
        select: {
          id: true,
          name: true,
          yoe: true,
          about: true,
          education: true,
          languages: true,
          specialization: {
            select: { name: true, description: true },
          },
          hospitals: {
            select: { name: true, address: true },
            orderBy: { name: "asc" },
          },
          blogPosts: {
            where: { published: true },
            select: {
              title: true,
              summary: true,
              disease: { select: { name: true } },
            },
            orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
            take: 10,
          },
          videos: {
            where: { published: true },
            select: {
              title: true,
              topic: true,
              disease: { select: { name: true } },
            },
            orderBy: [{ createdAt: "desc" }],
            take: 12,
          },
        },
        orderBy: { id: "asc" },
      }),
      db.patientCondition.groupBy({
        by: ["hospitalId", "diseaseId", "status"],
        _count: { id: true },
      }),
      db.patientCondition.groupBy({
        by: ["doctorId", "diseaseId", "status"],
        _count: { id: true },
      }),
      db.disease.findMany({
        select: { id: true, name: true, type: true },
      }),
    ]);

  const diseasesById = new Map(diseases.map((d) => [d.id, d]));
  const hospitalConditionMap = buildConditionMap(
    hospitalConditions,
    "hospitalId",
    diseasesById,
  );
  const doctorConditionMap = buildConditionMap(
    doctorConditions,
    "doctorId",
    diseasesById,
  );

  const blogDocs = blogs.map((blog) => buildBlogSearchDocument(blog));

  const hospitalDocs = hospitals.map((hospital) =>
    buildHospitalSearchDocument({
      id: hospital.id,
      name: hospital.name,
      address: hospital.address,
      facilities: hospital.facilities,
      doctors: hospital.doctor,
      treatedConditions: hospitalConditionMap.get(hospital.id),
      blogPosts: hospital.blogPosts,
      videos: hospital.doctorVideos,
    }),
  );

  const doctorDocs = doctors.map((doctor) =>
    buildDoctorSearchDocument({
      id: doctor.id,
      name: doctor.name,
      yoe: doctor.yoe,
      about: doctor.about,
      education: doctor.education,
      languages: doctor.languages,
      specialization: doctor.specialization,
      hospitals: doctor.hospitals,
      treatedConditions: doctorConditionMap.get(doctor.id),
      blogPosts: doctor.blogPosts,
      videos: doctor.videos,
    }),
  );

  return [...blogDocs, ...hospitalDocs, ...doctorDocs];
}

async function loadExistingIndexMap(
  db: DiscoverIndexerDb,
): Promise<Map<string, ExistingVectorRow>> {
  const rows = await db.$queryRaw<ExistingVectorRow[]>`
    SELECT
      "entityType"::text AS "entityType",
      "entityId",
      "contentHash",
      ("embedding" IS NOT NULL) AS "hasEmbedding"
    FROM "DiscoverVectorDocument"
  `;

  return new Map(
    rows.map((row) => [makeEntityKey(row.entityType, row.entityId), row]),
  );
}

async function pruneStaleVectorDocuments(
  db: DiscoverIndexerDb,
  existingMap: Map<string, ExistingVectorRow>,
  activeDocuments: DiscoverDocumentPayload[],
): Promise<number> {
  const activeKeys = new Set(
    activeDocuments.map((doc) => makeEntityKey(doc.entityType, doc.entityId)),
  );

  const staleByType: Record<DiscoverEntityTypeValue, number[]> = {
    BLOG_POST: [],
    HOSPITAL: [],
    DOCTOR: [],
  };

  for (const row of existingMap.values()) {
    if (!activeKeys.has(makeEntityKey(row.entityType, row.entityId))) {
      staleByType[row.entityType].push(row.entityId);
    }
  }

  let deleted = 0;
  for (const entityType of ["BLOG_POST", "HOSPITAL", "DOCTOR"] as const) {
    const ids = staleByType[entityType];
    if (!ids.length) continue;
    const res = await db.discoverVectorDocument.deleteMany({
      where: {
        entityType,
        entityId: { in: ids },
      },
    });
    deleted += res.count;
  }

  return deleted;
}

/**
 * Incrementally synchronizes `DiscoverVectorDocument` with all published blogs,
 * hospitals, and doctors. Unchanged documents (matching `contentHash` with an
 * existing embedding) are skipped; unpublished/deleted entities are pruned.
 */
export async function syncDiscoverVectorIndex(
  deps: SyncDiscoverIndexDeps = {},
): Promise<SyncDiscoverIndexResult> {
  const db =
    deps.db ??
    ((await import("../../config/prisma.ts")).default as unknown as DiscoverIndexerDb);
  const embed = deps.embed ?? ((text: string) => generateEmbedding(text));
  const upsert = deps.upsert ?? upsertDiscoverVectorDocument;
  const logger = deps.logger ?? console;

  const [documents, existingMap] = await Promise.all([
    loadAllDiscoverDocuments(db),
    loadExistingIndexMap(db),
  ]);

  let indexed = 0;
  let skipped = 0;
  let failed = 0;

  for (const doc of documents) {
    const existing = existingMap.get(makeEntityKey(doc.entityType, doc.entityId));
    if (
      existing &&
      existing.hasEmbedding &&
      existing.contentHash === doc.contentHash
    ) {
      skipped += 1;
      continue;
    }

    try {
      const embedding = await embed(doc.documentText);
      await upsert(doc, embedding, db);
      indexed += 1;
    } catch (error) {
      failed += 1;
      logger.warn(
        `[discover-indexer] Failed to index ${doc.entityType}#${doc.entityId}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const deleted = await pruneStaleVectorDocuments(db, existingMap, documents);

  return {
    totalDocuments: documents.length,
    indexed,
    skipped,
    deleted,
    failed,
  };
}

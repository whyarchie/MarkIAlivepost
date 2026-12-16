import { AppError } from "../../utils/AppError.ts";
import {
  buildConditionMap,
  type ConditionGroupRow,
  type DiseaseLookupRecord,
} from "./discover.conditions.ts";
import type {
  DiscoverEntityTypeValue,
  TreatedConditionSummary,
} from "./discover.document.ts";
import {
  formatVectorLiteral,
  generateEmbedding,
} from "./discover.embeddings.ts";

export type DiscoverSearchType = "ALL" | "HOSPITALS" | "DOCTORS";

export type VectorSearchMatch = {
  entityType: DiscoverEntityTypeValue;
  entityId: number;
  title: string;
  cityHint: string | null;
  similarity: number;
};

export type MatchedBlogEvidence = {
  id: number;
  slug: string;
  title: string;
  summary: string;
  similarity: number;
  disease: {
    id: number;
    name: string;
    type: "CHRONIC" | "ACUTE";
  } | null;
  doctor: {
    id: number;
    name: string;
    username: string;
  } | null;
  hospital: {
    id: number;
    name: string;
    userId: string;
  } | null;
};

export type HydratedHospitalCandidate = {
  id: number;
  name: string;
  userId: string;
  address: string;
  helplineNumber: string;
  logoUrl: string | null;
  facilities: string[];
  similarity: number;
  curedConditions: TreatedConditionSummary[];
  matchedBlogs: MatchedBlogEvidence[];
};

export type HydratedDoctorCandidate = {
  id: number;
  name: string;
  username: string;
  yoe: number;
  profileImage: string | null;
  consultationFee: number | null;
  languages: string[];
  specialization: {
    id: number;
    name: string;
  };
  hospitals: HospitalRow[];
  similarity: number;
  curedConditions: TreatedConditionSummary[];
  matchedBlogs: MatchedBlogEvidence[];
};

export type DiscoverVectorSearchResult = {
  query: string;
  type: DiscoverSearchType;
  city: string | null;
  hospitals: HydratedHospitalCandidate[];
  doctors: HydratedDoctorCandidate[];
  matchedStories: MatchedBlogEvidence[];
};

type HospitalRow = {
  id: number;
  name: string;
  userId: string;
  address: string;
  helplineNumber: string;
  logoUrl: string | null;
  facilities: string[];
};

type DoctorRow = {
  id: number;
  name: string;
  username: string;
  yoe: number;
  profileImage: string | null;
  consultationFee: number | null;
  languages: string[];
  specialization: {
    id: number;
    name: string;
  };
  hospitals: HospitalRow[];
};

type BlogHydrationRow = {
  id: number;
  slug: string;
  title: string;
  summary: string;
  disease: {
    id: number;
    name: string;
    type: "CHRONIC" | "ACUTE";
  } | null;
  doctor: DoctorRow | null;
  hospital: HospitalRow | null;
};

export type DiscoverSearchDb = {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
  blogPost: {
    findMany(args: unknown): Promise<BlogHydrationRow[]>;
  };
  hospital: {
    findMany(args: unknown): Promise<HospitalRow[]>;
  };
  doctor: {
    findMany(args: unknown): Promise<DoctorRow[]>;
  };
  patientCondition: {
    groupBy(args: unknown): Promise<ConditionGroupRow[]>;
  };
  disease: {
    findMany(args: unknown): Promise<DiseaseLookupRecord[]>;
  };
};

export type DiscoverSearchDeps = {
  db?: DiscoverSearchDb;
  embed?: (text: string) => Promise<number[]>;
};

export type DiscoverSearchParams = {
  query: string;
  type?: DiscoverSearchType;
  city?: string | null;
  candidateLimit?: number;
};

const HOSPITAL_PUBLIC_SELECT = {
  id: true,
  name: true,
  userId: true,
  address: true,
  helplineNumber: true,
  logoUrl: true,
  facilities: true,
} as const;

const DOCTOR_PUBLIC_SELECT = {
  id: true,
  name: true,
  username: true,
  yoe: true,
  profileImage: true,
  consultationFee: true,
  languages: true,
  specialization: {
    select: {
      id: true,
      name: true,
    },
  },
  hospitals: {
    select: HOSPITAL_PUBLIC_SELECT,
    orderBy: { name: "asc" },
  },
} as const;

export function resolveAllowedEntityTypes(
  type: DiscoverSearchType,
): DiscoverEntityTypeValue[] {
  if (type === "HOSPITALS") return ["BLOG_POST", "HOSPITAL"];
  if (type === "DOCTORS") return ["BLOG_POST", "DOCTOR"];
  return ["BLOG_POST", "HOSPITAL", "DOCTOR"];
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function queryVectorMatches(
  db: DiscoverSearchDb,
  vectorLiteral: string,
  allowedTypes: DiscoverEntityTypeValue[],
  city: string | null,
  limit: number,
): Promise<VectorSearchMatch[]> {
  if (city) {
    const likePattern = `%${escapeLikePattern(city)}%`;
    return db.$queryRaw<VectorSearchMatch[]>`
      SELECT
        "entityType"::text AS "entityType",
        "entityId",
        "title",
        "cityHint",
        (1 - ("embedding" <=> ${vectorLiteral}::vector))::float8 AS "similarity"
      FROM "DiscoverVectorDocument"
      WHERE "embedding" IS NOT NULL
        AND "entityType" = ANY(${allowedTypes}::"DiscoverEntityType"[])
        AND "cityHint" ILIKE ${likePattern} ESCAPE '\'
      ORDER BY "embedding" <=> ${vectorLiteral}::vector ASC
      LIMIT ${limit}
    `;
  }

  return db.$queryRaw<VectorSearchMatch[]>`
    SELECT
      "entityType"::text AS "entityType",
      "entityId",
      "title",
      "cityHint",
      (1 - ("embedding" <=> ${vectorLiteral}::vector))::float8 AS "similarity"
    FROM "DiscoverVectorDocument"
    WHERE "embedding" IS NOT NULL
      AND "entityType" = ANY(${allowedTypes}::"DiscoverEntityType"[])
    ORDER BY "embedding" <=> ${vectorLiteral}::vector ASC
    LIMIT ${limit}
  `;
}

function roundSimilarity(score: number): number {
  return Math.round(score * 10_000) / 10_000;
}

function upsertHospitalCandidate(
  map: Map<number, Omit<HydratedHospitalCandidate, "curedConditions">>,
  hospital: HospitalRow,
  similarity: number,
  blogEvidence?: MatchedBlogEvidence,
) {
  const existing = map.get(hospital.id);
  const rounded = roundSimilarity(similarity);
  if (!existing) {
    map.set(hospital.id, {
      ...hospital,
      similarity: rounded,
      matchedBlogs: blogEvidence ? [blogEvidence] : [],
    });
    return;
  }

  existing.similarity = Math.max(existing.similarity, rounded);
  if (
    blogEvidence &&
    !existing.matchedBlogs.some((item) => item.id === blogEvidence.id)
  ) {
    existing.matchedBlogs.push(blogEvidence);
  }
}

function upsertDoctorCandidate(
  map: Map<number, Omit<HydratedDoctorCandidate, "curedConditions">>,
  doctor: DoctorRow,
  similarity: number,
  blogEvidence?: MatchedBlogEvidence,
) {
  const existing = map.get(doctor.id);
  const rounded = roundSimilarity(similarity);
  if (!existing) {
    map.set(doctor.id, {
      ...doctor,
      similarity: rounded,
      matchedBlogs: blogEvidence ? [blogEvidence] : [],
    });
    return;
  }

  existing.similarity = Math.max(existing.similarity, rounded);
  if (
    blogEvidence &&
    !existing.matchedBlogs.some((item) => item.id === blogEvidence.id)
  ) {
    existing.matchedBlogs.push(blogEvidence);
  }
}

async function loadConditionSummaries(
  db: DiscoverSearchDb,
  hospitalIds: number[],
  doctorIds: number[],
) {
  if (!hospitalIds.length && !doctorIds.length) {
    return {
      hospitalMap: new Map<number, TreatedConditionSummary[]>(),
      doctorMap: new Map<number, TreatedConditionSummary[]>(),
    };
  }

  const [hospitalGroups, doctorGroups] = await Promise.all([
    hospitalIds.length
      ? db.patientCondition.groupBy({
          by: ["hospitalId", "diseaseId", "status"],
          where: { hospitalId: { in: hospitalIds } },
          _count: { id: true },
        })
      : Promise.resolve([]),
    doctorIds.length
      ? db.patientCondition.groupBy({
          by: ["doctorId", "diseaseId", "status"],
          where: { doctorId: { in: doctorIds } },
          _count: { id: true },
        })
      : Promise.resolve([]),
  ]);

  const diseaseIds = Array.from(
    new Set([
      ...hospitalGroups.map((r) => r.diseaseId),
      ...doctorGroups.map((r) => r.diseaseId),
    ]),
  );

  const diseases = diseaseIds.length
    ? await db.disease.findMany({
        where: { id: { in: diseaseIds } },
        select: { id: true, name: true, type: true },
      })
    : [];

  const diseasesById = new Map(diseases.map((d) => [d.id, d]));

  return {
    hospitalMap: buildConditionMap(hospitalGroups, "hospitalId", diseasesById),
    doctorMap: buildConditionMap(doctorGroups, "doctorId", diseasesById),
  };
}

/**
 * Pure pgvector retrieval + live Prisma hydration:
 * 1. Embeds the patient query
 * 2. Retrieves top matching BLOG_POST, HOSPITAL, and DOCTOR vectors
 * 3. Hydrates live PostgreSQL records (linking matched blogs to their hospital & doctor)
 * 4. Attaches live anonymized cured condition counts
 */
export async function searchDiscoverCandidates(
  params: DiscoverSearchParams,
  deps: DiscoverSearchDeps = {},
): Promise<DiscoverVectorSearchResult> {
  const query = params.query.trim();
  if (!query) {
    throw new AppError("Search query cannot be empty", 400);
  }

  const type: DiscoverSearchType = params.type ?? "ALL";
  const city = params.city?.trim() || null;
  const candidateLimit = Math.min(
    Math.max(Math.floor(params.candidateLimit ?? 16), 1),
    40,
  );

  const db =
    deps.db ??
    ((await import("../../config/prisma.ts")).default as unknown as DiscoverSearchDb);
  const embed = deps.embed ?? ((text: string) => generateEmbedding(text));

  const embeddingInput = city ? `${query}\nPreferred location: ${city}` : query;
  const queryVector = await embed(embeddingInput);
  const vectorLiteral = formatVectorLiteral(queryVector);
  const allowedTypes = resolveAllowedEntityTypes(type);

  const matches = await queryVectorMatches(
    db,
    vectorLiteral,
    allowedTypes,
    city,
    candidateLimit,
  );

  if (!matches.length) {
    return {
      query,
      type,
      city,
      hospitals: [],
      doctors: [],
      matchedStories: [],
    };
  }

  const blogSimilarityById = new Map<number, number>();
  const hospitalSimilarityById = new Map<number, number>();
  const doctorSimilarityById = new Map<number, number>();

  for (const match of matches) {
    if (match.entityType === "BLOG_POST") {
      const prev = blogSimilarityById.get(match.entityId) ?? -1;
      blogSimilarityById.set(match.entityId, Math.max(prev, match.similarity));
    } else if (match.entityType === "HOSPITAL") {
      const prev = hospitalSimilarityById.get(match.entityId) ?? -1;
      hospitalSimilarityById.set(match.entityId, Math.max(prev, match.similarity));
    } else if (match.entityType === "DOCTOR") {
      const prev = doctorSimilarityById.get(match.entityId) ?? -1;
      doctorSimilarityById.set(match.entityId, Math.max(prev, match.similarity));
    }
  }

  const blogIds = Array.from(blogSimilarityById.keys());
  const hospitalIds = Array.from(hospitalSimilarityById.keys());
  const doctorIds = Array.from(doctorSimilarityById.keys());

  const [blogs, hospitals, doctors] = await Promise.all([
    blogIds.length
      ? db.blogPost.findMany({
          where: { id: { in: blogIds }, published: true },
          select: {
            id: true,
            slug: true,
            title: true,
            summary: true,
            disease: {
              select: { id: true, name: true, type: true },
            },
            doctor: { select: DOCTOR_PUBLIC_SELECT },
            hospital: { select: HOSPITAL_PUBLIC_SELECT },
          },
        })
      : Promise.resolve([]),
    hospitalIds.length && type !== "DOCTORS"
      ? db.hospital.findMany({
          where: { id: { in: hospitalIds } },
          select: HOSPITAL_PUBLIC_SELECT,
        })
      : Promise.resolve([]),
    doctorIds.length && type !== "HOSPITALS"
      ? db.doctor.findMany({
          where: { id: { in: doctorIds } },
          select: DOCTOR_PUBLIC_SELECT,
        })
      : Promise.resolve([]),
  ]);

  const hospitalCandidates = new Map<
    number,
    Omit<HydratedHospitalCandidate, "curedConditions">
  >();
  const doctorCandidates = new Map<
    number,
    Omit<HydratedDoctorCandidate, "curedConditions">
  >();
  const matchedStories: MatchedBlogEvidence[] = [];

  for (const hospital of hospitals) {
    const similarity = hospitalSimilarityById.get(hospital.id) ?? 0;
    upsertHospitalCandidate(hospitalCandidates, hospital, similarity);
  }

  for (const doctor of doctors) {
    const similarity = doctorSimilarityById.get(doctor.id) ?? 0;
    upsertDoctorCandidate(doctorCandidates, doctor, similarity);
  }

  // Hydrate Hospitals & Doctors discovered through matched recovery blogs
  for (const blog of blogs) {
    const similarity = blogSimilarityById.get(blog.id) ?? 0;
    const evidence: MatchedBlogEvidence = {
      id: blog.id,
      slug: blog.slug,
      title: blog.title,
      summary: blog.summary,
      similarity: roundSimilarity(similarity),
      disease: blog.disease,
      doctor: blog.doctor
        ? { id: blog.doctor.id, name: blog.doctor.name, username: blog.doctor.username }
        : null,
      hospital: blog.hospital
        ? { id: blog.hospital.id, name: blog.hospital.name, userId: blog.hospital.userId }
        : null,
    };
    matchedStories.push(evidence);

    if (type !== "DOCTORS") {
      if (blog.hospital) {
        upsertHospitalCandidate(hospitalCandidates, blog.hospital, similarity, evidence);
      } else if (blog.doctor?.hospitals.length) {
        for (const affiliatedHospital of blog.doctor.hospitals) {
          upsertHospitalCandidate(
            hospitalCandidates,
            affiliatedHospital,
            similarity,
            evidence,
          );
        }
      }
    }

    if (type !== "HOSPITALS" && blog.doctor) {
      upsertDoctorCandidate(doctorCandidates, blog.doctor, similarity, evidence);
    }
  }

  const allHospitalIds = Array.from(hospitalCandidates.keys());
  const allDoctorIds = Array.from(doctorCandidates.keys());
  const { hospitalMap, doctorMap } = await loadConditionSummaries(
    db,
    allHospitalIds,
    allDoctorIds,
  );

  const hydratedHospitals: HydratedHospitalCandidate[] = Array.from(
    hospitalCandidates.values(),
  )
    .map((hospital) => ({
      ...hospital,
      matchedBlogs: [...hospital.matchedBlogs].sort(
        (a, b) => b.similarity - a.similarity,
      ),
      curedConditions: (hospitalMap.get(hospital.id) ?? []).filter(
        (c) => c.curedCount > 0,
      ),
    }))
    .sort((a, b) => b.similarity - a.similarity || a.name.localeCompare(b.name));

  const hydratedDoctors: HydratedDoctorCandidate[] = Array.from(
    doctorCandidates.values(),
  )
    .map((doctor) => ({
      ...doctor,
      matchedBlogs: [...doctor.matchedBlogs].sort(
        (a, b) => b.similarity - a.similarity,
      ),
      curedConditions: (doctorMap.get(doctor.id) ?? []).filter(
        (c) => c.curedCount > 0,
      ),
    }))
    .sort((a, b) => b.similarity - a.similarity || b.yoe - a.yoe);

  matchedStories.sort((a, b) => b.similarity - a.similarity);

  return {
    query,
    type,
    city,
    hospitals: hydratedHospitals,
    doctors: hydratedDoctors,
    matchedStories,
  };
}

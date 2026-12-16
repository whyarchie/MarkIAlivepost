import type { TreatedConditionSummary } from "./discover.document.ts";

export type DiseaseLookupRecord = {
  id: number;
  name: string;
  type: "CHRONIC" | "ACUTE";
};

export type ConditionGroupRow = {
  hospitalId?: number | null;
  doctorId?: number | null;
  diseaseId: number;
  status: "STABLE" | "CRITICAL" | "RECOVERED";
  _count: { id: number };
};

/**
 * Aggregates anonymized `PatientCondition` groupBy rows into per-hospital
 * or per-doctor condition recovery summaries, sorted by cured count descending.
 */
export function buildConditionMap(
  rows: ConditionGroupRow[],
  ownerField: "hospitalId" | "doctorId",
  diseasesById: Map<number, DiseaseLookupRecord>,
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

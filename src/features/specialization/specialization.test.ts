import { beforeEach, describe, expect, mock, test } from "bun:test";

const specializationCreate = mock(async (query: any) => ({
  id: 1,
  name: query.data.name,
  description: query.data.description ?? null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
}));
const specializationFindMany = mock(async (_query: any) => []);
const specializationFindUnique = mock(async (_query: any): Promise<Record<string, unknown> | null> => null);
const specializationUpdate = mock(async (query: any) => ({
  id: query.where.id,
  name: query.data.name ?? "Cardiology",
  description: query.data.description ?? null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
}));

mock.module("../../config/prisma", () => ({
  default: {
    specialization: {
      create: specializationCreate,
      findMany: specializationFindMany,
      findUnique: specializationFindUnique,
      update: specializationUpdate,
    },
  },
}));

const {
  CreateSpecialization,
  GetAllSpecializations,
  GetSpecializationById,
  SearchSpecializations,
  UpdateSpecialization,
} = await import("./specialization.service");
const {
  SpecializationCreateSchema,
  SpecializationUpdateSchema,
} = await import("./specialization.schema");

beforeEach(() => {
  specializationCreate.mockClear();
  specializationFindMany.mockClear();
  specializationFindMany.mockResolvedValue([]);
  specializationFindUnique.mockClear();
  specializationFindUnique.mockResolvedValue(null);
  specializationUpdate.mockClear();
});

describe("specialization management", () => {
  test("CreateSpecialization creates record and maps duplicate names to 409", async () => {
    const created = await CreateSpecialization({
      name: "Cardiology",
      description: "Heart care",
    });

    expect(created).toMatchObject({ id: 1, name: "Cardiology", description: "Heart care" });
    expect(specializationCreate).toHaveBeenCalledTimes(1);

    specializationCreate.mockRejectedValueOnce({ code: "P2002" });
    await expect(CreateSpecialization({ name: "Cardiology" })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  test("GetAllSpecializations, SearchSpecializations, and GetSpecializationById query properly", async () => {
    await GetAllSpecializations();
    expect(specializationFindMany.mock.calls[0]?.[0]).toMatchObject({
      orderBy: { name: "asc" },
    });

    await SearchSpecializations("cardio");
    expect(specializationFindMany.mock.calls[1]?.[0]).toMatchObject({
      where: { name: { contains: "cardio", mode: "insensitive" } },
    });

    specializationFindUnique.mockResolvedValueOnce({ id: 2, name: "Neurology" });
    await expect(GetSpecializationById(2)).resolves.toMatchObject({
      id: 2,
      name: "Neurology",
    });

    specializationFindUnique.mockResolvedValueOnce(null);
    await expect(GetSpecializationById(999)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  test("UpdateSpecialization updates fields and handles 404/409", async () => {
    const updated = await UpdateSpecialization({
      id: 1,
      description: null,
    });

    expect(updated).toMatchObject({ id: 1, description: null });

    specializationUpdate.mockRejectedValueOnce({ code: "P2025" });
    await expect(UpdateSpecialization({ id: 999, name: "Ortho" })).rejects.toMatchObject({
      statusCode: 404,
    });

    specializationUpdate.mockRejectedValueOnce({ code: "P2002" });
    await expect(UpdateSpecialization({ id: 1, name: "Pulmonology" })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  test("validates specialization schemas", () => {
    expect(SpecializationCreateSchema.safeParse({ name: "Cardiology" }).success).toBe(true);
    expect(SpecializationCreateSchema.safeParse({ name: "A" }).success).toBe(false);
    expect(SpecializationUpdateSchema.safeParse({ id: 1 }).success).toBe(false);
    expect(
      SpecializationUpdateSchema.safeParse({ id: "1", name: "Neurology" }).success,
    ).toBe(true);
  });
});

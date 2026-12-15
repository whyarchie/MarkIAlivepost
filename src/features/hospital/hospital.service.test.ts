import { beforeEach, describe, expect, mock, test } from "bun:test";

const hospitalFindFirst = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const blogPostFindMany = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const doctorVideoFindMany = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const patientConditionGroupBy = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const diseaseFindMany = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);

mock.module("../../config/prisma", () => ({
  default: {
    hospital: {
      findFirst: hospitalFindFirst,
    },
    blogPost: {
      findMany: blogPostFindMany,
    },
    doctorVideo: {
      findMany: doctorVideoFindMany,
    },
    patientCondition: {
      groupBy: patientConditionGroupBy,
    },
    disease: {
      findMany: diseaseFindMany,
    },
  },
}));

const { GetPublicHospitalProfile } = await import("./hospital.service");
const { HospitalPublicIdentifierSchema } = await import("./hospital.schema");

beforeEach(() => {
  hospitalFindFirst.mockClear();
  hospitalFindFirst.mockResolvedValue(null);
  blogPostFindMany.mockClear();
  blogPostFindMany.mockResolvedValue([]);
  doctorVideoFindMany.mockClear();
  doctorVideoFindMany.mockResolvedValue([]);
  patientConditionGroupBy.mockClear();
  patientConditionGroupBy.mockResolvedValue([]);
  diseaseFindMany.mockClear();
  diseaseFindMany.mockResolvedValue([]);
});

describe("public hospital profile", () => {
  test("HospitalPublicIdentifierSchema validates userId and numeric id", () => {
    expect(HospitalPublicIdentifierSchema.safeParse("apollo_care").success).toBe(true);
    expect(HospitalPublicIdentifierSchema.safeParse("12").success).toBe(true);
    expect(HospitalPublicIdentifierSchema.safeParse("bad-slug!").success).toBe(false);
    expect(HospitalPublicIdentifierSchema.safeParse("").success).toBe(false);
  });

  test("GetPublicHospitalProfile returns doctors, videos, blogs, and anonymized condition stats without sensitive fields", async () => {
    hospitalFindFirst.mockResolvedValueOnce({
      id: 3,
      name: "Apollo Care",
      userId: "apollo_care",
      address: "12 MG Road, Bengaluru",
      helplineNumber: "18001234567",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      doctor: [
        {
          id: 7,
          name: "Dr. Rajesh Sharma",
          username: "dr.sharma",
          yoe: 12,
          about: "Senior physician",
          education: ["MBBS", "MD"],
          gender: "MALE",
          languages: ["English", "Hindi"],
          consultationFee: 900,
          specialization: { id: 1, name: "Internal Medicine", description: null },
        },
      ],
    });

    patientConditionGroupBy.mockResolvedValueOnce([
      { diseaseId: 10, status: "RECOVERED", _count: { id: 5 } },
      { diseaseId: 10, status: "STABLE", _count: { id: 2 } },
      { diseaseId: 11, status: "CRITICAL", _count: { id: 1 } },
    ]);

    diseaseFindMany.mockResolvedValueOnce([
      {
        id: 10,
        name: "Hypertension",
        type: "CHRONIC",
        description: "Blood pressure care",
      },
      {
        id: 11,
        name: "Pneumonia",
        type: "ACUTE",
        description: "Lung infection",
      },
    ]);

    const profile = await GetPublicHospitalProfile("apollo_care");

    expect(profile.name).toBe("Apollo Care");
    expect((hospitalFindFirst.mock.calls[0]?.[0] as any).select.password).toBeUndefined();
    expect((hospitalFindFirst.mock.calls[0]?.[0] as any).select.contactNumber).toBeUndefined();
    expect((hospitalFindFirst.mock.calls[0]?.[0] as any).select.email).toBeUndefined();
    expect((hospitalFindFirst.mock.calls[0]?.[0] as any).select.balance).toBeUndefined();
    expect((hospitalFindFirst.mock.calls[0]?.[0] as any).select.perDayPatientCost).toBeUndefined();
    expect(profile.doctors).toHaveLength(1);
    expect(profile.stats).toEqual({
      totalDoctors: 1,
      totalCasesTreated: 8,
      totalCuredCases: 5,
      uniqueConditionsCured: 1,
      uniqueConditionsTreated: 2,
    });
    expect(profile.curedConditions).toHaveLength(1);
    expect(profile.treatedConditions).toHaveLength(2);

    hospitalFindFirst.mockResolvedValueOnce(null);
    await expect(GetPublicHospitalProfile("missing_hosp")).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

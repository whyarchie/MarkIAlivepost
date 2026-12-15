import { beforeEach, describe, expect, mock, test } from "bun:test";
import bcrypt from "bcrypt";

const baseDoctorProfile = {
  yoe: 8,
  about: "Consultant physician focusing on chronic care and internal medicine.",
  education: ["MBBS", "MD"] as ("MBBS" | "MD")[],
  specializationId: 1,
  gender: "MALE" as const,
  registrationNumber: "DMC-2018-49201",
  languages: ["English", "Hindi"],
  consultationFee: 900,
  contactEmail: "dr.shivam@alivepost.health",
  contactNumber: "9811011099",
};

const doctorFindUnique = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const doctorFindFirst = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const doctorFindMany = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const doctorCreate = mock(async (query: any) => ({
  id: 1,
  name: query.data.name,
  username: query.data.username,
  yoe: query.data.yoe,
  about: query.data.about ?? null,
  profileImage: query.data.profileImage ?? null,
  education: query.data.education,
  specializationId: query.data.specializationId,
  specialization: { id: query.data.specializationId, name: "Internal Medicine", description: null },
  gender: query.data.gender,
  registrationNumber: query.data.registrationNumber ?? null,
  languages: query.data.languages ?? [],
  consultationFee: query.data.consultationFee ?? null,
  contactEmail: query.data.contactEmail ?? null,
  contactNumber: query.data.contactNumber ?? null,
  hospitals: [],
}));
const doctorUpdate = mock(async (query: any) => ({
  id: 1,
  name: query?.data?.name ?? "Dr. Rajesh Sharma",
  username: query?.data?.username ?? "dr.sharma",
  ...baseDoctorProfile,
  ...query?.data,
  hospitals: [],
}));
const hospitalFindMany = mock(async (query: any) =>
  (query?.where?.id?.in ?? []).map((id: number) => ({ id })),
);
const specializationFindUnique = mock(async (query: any): Promise<Record<string, unknown> | null> =>
  query?.where?.id ? { id: query.where.id } : null,
);
const patientConditionGroupBy = mock(async (_query: any): Promise<Array<Record<string, unknown>>> => []);
const diseaseFindMany = mock(async (_query: any): Promise<Array<Record<string, unknown>>> => []);
const blogPostFindMany = mock(async (_query: any): Promise<Array<Record<string, unknown>>> => []);
const doctorVideoFindMany = mock(async (_query: any): Promise<Array<Record<string, unknown>>> => []);

mock.module("../../config/prisma", () => ({
  default: {
    doctor: {
      findUnique: doctorFindUnique,
      findFirst: doctorFindFirst,
      findMany: doctorFindMany,
      create: doctorCreate,
      update: doctorUpdate,
    },
    hospital: {
      findMany: hospitalFindMany,
    },
    specialization: {
      findUnique: specializationFindUnique,
    },
    patientCondition: {
      groupBy: patientConditionGroupBy,
    },
    disease: {
      findMany: diseaseFindMany,
    },
    blogPost: {
      findMany: blogPostFindMany,
    },
    doctorVideo: {
      findMany: doctorVideoFindMany,
    },
  },
}));

const {
  AssignDoctorToHospital,
  CreateDoctor,
  DoctorLogin,
  GetAllDoctorsForAdmin,
  GetDoctorByHostpialId,
  getDoctorInformation,
  GetDoctorProfile,
  GetPublicDoctorProfileByUsername,
  RemoveDoctorFromHospital,
  SearchDoctorForHospital,
  SearchDoctorsForAdmin,
  UpdateDoctorProfile,
} = await import("./doctor.service");
const {
  AdminDoctorCreateSchema,
  AdminDoctorUpdateSchema,
  DoctorAssignSchema,
  DoctorLoginSchema,
  DoctorSchema,
  DoctorSelfUpdateSchema,
  DoctorUnlinkSchema,
} = await import("./doctor.schema");

beforeEach(() => {
  doctorFindUnique.mockClear();
  doctorFindUnique.mockResolvedValue(null);
  doctorFindFirst.mockClear();
  doctorFindFirst.mockResolvedValue(null);
  doctorFindMany.mockClear();
  doctorFindMany.mockResolvedValue([]);
  doctorCreate.mockClear();
  doctorUpdate.mockClear();
  hospitalFindMany.mockClear();
  hospitalFindMany.mockImplementation(async (query: any) =>
    (query?.where?.id?.in ?? []).map((id: number) => ({ id })),
  );
  specializationFindUnique.mockClear();
  specializationFindUnique.mockImplementation(async (query: any) =>
    query?.where?.id ? { id: query.where.id } : null,
  );
  patientConditionGroupBy.mockClear();
  patientConditionGroupBy.mockResolvedValue([]);
  diseaseFindMany.mockClear();
  diseaseFindMany.mockResolvedValue([]);
  blogPostFindMany.mockClear();
  blogPostFindMany.mockResolvedValue([]);
  doctorVideoFindMany.mockClear();
  doctorVideoFindMany.mockResolvedValue([]);
});

describe("doctor hospital many-to-many with username and password", () => {
  test("CreateDoctor creates a new doctor with password, profile fields, and connects hospital", async () => {
    const result = await CreateDoctor({
      name: "Dr. Shivam",
      username: "dr.shivam",
      password: "hashed-password",
      hospitalId: 5,
      ...baseDoctorProfile,
    });

    expect(result).toEqual({
      id: 1,
      name: "Dr. Shivam",
      username: "dr.shivam",
      ...baseDoctorProfile,
      profileImage: null,
      specialization: { id: 1, name: "Internal Medicine", description: null },
      hospitals: [],
    });
    expect(doctorCreate).toHaveBeenCalledTimes(1);
    expect(doctorCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "hashed-password",
        ...baseDoctorProfile,
        hospitals: { connect: [{ id: 5 }] },
      },
    });
  });

  test("CreateDoctor rejects duplicate username instead of auto-linking", async () => {
    doctorFindUnique.mockResolvedValueOnce({ id: 7 });

    await expect(
      CreateDoctor({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "hashed-password",
        hospitalId: 9,
        ...baseDoctorProfile,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(doctorCreate).not.toHaveBeenCalled();
    expect(doctorUpdate).not.toHaveBeenCalled();
  });

  test("CreateDoctor allows Admin to create standalone or multi-hospital doctors", async () => {
    await CreateDoctor({
      name: "Dr. Standalone",
      username: "dr.standalone",
      password: "hashed-password",
      hospitalIds: [],
      ...baseDoctorProfile,
    });

    expect(hospitalFindMany).not.toHaveBeenCalled();
    expect((doctorCreate.mock.calls[0]?.[0] as any).data.hospitals).toBeUndefined();

    await CreateDoctor({
      name: "Dr. Multi",
      username: "dr.multi",
      password: "hashed-password",
      hospitalIds: [1, 2],
      ...baseDoctorProfile,
    });

    expect(hospitalFindMany).toHaveBeenCalledTimes(1);
    expect(doctorCreate.mock.calls[1]?.[0]).toMatchObject({
      data: {
        name: "Dr. Multi",
        username: "dr.multi",
        password: "hashed-password",
        ...baseDoctorProfile,
        hospitals: { connect: [{ id: 1 }, { id: 2 }] },
      },
    });
  });

  test("CreateDoctor rejects unknown hospitalIds, unknown specializationId, and duplicate registrationNumber", async () => {
    hospitalFindMany.mockResolvedValueOnce([{ id: 1 }]);
    await expect(
      CreateDoctor({
        name: "Dr. Bad Hospital",
        username: "dr.bad",
        password: "hashed-password",
        hospitalIds: [1, 999],
        ...baseDoctorProfile,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(doctorCreate).not.toHaveBeenCalled();

    specializationFindUnique.mockResolvedValueOnce(null);
    await expect(
      CreateDoctor({
        name: "Dr. Bad Spec",
        username: "dr.badspec",
        password: "hashed-password",
        hospitalIds: [],
        ...baseDoctorProfile,
        specializationId: 999,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(doctorCreate).not.toHaveBeenCalled();

    doctorCreate.mockRejectedValueOnce({ code: "P2002" });
    await expect(
      CreateDoctor({
        name: "Dr. Duplicate Reg",
        username: "dr.dupreg",
        password: "hashed-password",
        hospitalIds: [],
        ...baseDoctorProfile,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test("DoctorLogin authenticates valid credentials and omits password", async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
    const hashed = await bcrypt.hash("Doctor@123", 4);

    doctorFindUnique.mockResolvedValueOnce({
      id: 3,
      name: "Dr. Shivam",
      username: "dr.shivam",
      password: hashed,
      hospitals: [{ id: 1, name: "Apollo" }],
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    });

    const loginResult = await DoctorLogin({
      username: "dr.shivam",
      password: "Doctor@123",
    });

    expect(loginResult.token).toBeTruthy();
    expect(loginResult.safeData).toMatchObject({
      id: 3,
      name: "Dr. Shivam",
      username: "dr.shivam",
      hospitals: [{ id: 1, name: "Apollo" }],
    });
    expect("password" in loginResult.safeData).toBe(false);

    doctorFindUnique.mockResolvedValueOnce({
      id: 3,
      name: "Dr. Shivam",
      username: "dr.shivam",
      password: hashed,
      hospitals: [],
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    });

    await expect(
      DoctorLogin({ username: "dr.shivam", password: "WrongPassword1" }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  test("GetDoctorProfile returns profile without password or throws 404", async () => {
    doctorFindUnique.mockResolvedValueOnce({
      id: 3,
      name: "Dr. Shivam",
      username: "dr.shivam",
      hospitals: [{ id: 1, name: "Apollo" }],
    });

    const profile = await GetDoctorProfile(3);
    expect(profile).toMatchObject({ id: 3, username: "dr.shivam" });
    expect((doctorFindUnique.mock.calls[0]?.[0] as any).select.password).toBeUndefined();

    doctorFindUnique.mockResolvedValueOnce(null);
    await expect(GetDoctorProfile(999)).rejects.toMatchObject({ statusCode: 404 });
  });

  test("AssignDoctorToHospital requires valid doctor password for Hospital callers", async () => {
    const hashed = await bcrypt.hash("Doctor@123", 4);

    await expect(
      AssignDoctorToHospital(12, { username: "dr.shivam" }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Wrong password -> 401
    doctorFindFirst.mockResolvedValueOnce({
      id: 3,
      password: hashed,
      hospitals: [],
    });
    await expect(
      AssignDoctorToHospital(12, {
        username: "dr.shivam",
        password: "WrongPassword1",
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Missing doctor -> 401 (non-enumerating for hospitals)
    doctorFindFirst.mockResolvedValueOnce(null);
    await expect(
      AssignDoctorToHospital(12, {
        username: "dr.missing",
        password: "Doctor@123",
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Valid password -> links doctor
    doctorFindFirst.mockResolvedValueOnce({
      id: 3,
      password: hashed,
      hospitals: [],
    });
    await AssignDoctorToHospital(12, {
      username: "dr.shivam",
      password: "Doctor@123",
    });

    expect(doctorUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 3 },
      data: { hospitals: { connect: { id: 12 } } },
    });

    // Already linked -> 409
    doctorFindFirst.mockResolvedValueOnce({
      id: 3,
      password: hashed,
      hospitals: [{ id: 12 }],
    });
    await expect(
      AssignDoctorToHospital(12, {
        username: "dr.shivam",
        password: "Doctor@123",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test("AssignDoctorToHospital allows Admin to link without password", async () => {
    doctorFindFirst.mockResolvedValueOnce({
      id: 3,
      password: "hashed-password",
      hospitals: [],
    });

    await AssignDoctorToHospital(
      12,
      { doctorId: 3 },
      { requirePassword: false },
    );

    expect(doctorUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 3 },
      data: { hospitals: { connect: { id: 12 } } },
    });
  });

  test("RemoveDoctorFromHospital disconnects a linked doctor and rejects unlinked doctors", async () => {
    doctorFindFirst.mockResolvedValueOnce({ id: 4 });

    await RemoveDoctorFromHospital(12, { doctorId: 4 });

    expect(doctorUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 4 },
      data: { hospitals: { disconnect: { id: 12 } } },
    });

    doctorFindFirst.mockResolvedValueOnce(null);
    await expect(
      RemoveDoctorFromHospital(12, { doctorId: 4 }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  test("Hospital queries strictly isolate doctors to that hospital without password", async () => {
    await GetDoctorByHostpialId(9);
    expect(doctorFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { hospitals: { some: { id: 9 } } },
    });
    expect(
      (doctorFindMany.mock.calls[0]?.[0] as any).select.password,
    ).toBeUndefined();

    await SearchDoctorForHospital({ name: "shivam", id: 9 });
    expect(doctorFindMany.mock.calls[1]?.[0]).toMatchObject({
      where: { hospitals: { some: { id: 9 } } },
    });
    expect(
      (doctorFindMany.mock.calls[1]?.[0] as any).select.password,
    ).toBeUndefined();
  });

  test("Admin list and search query all doctors with hospitals and no password", async () => {
    await GetAllDoctorsForAdmin();
    expect(doctorFindMany.mock.calls[0]?.[0]).toMatchObject({
      select: {
        hospitals: { select: { id: true, name: true } },
      },
    });
    expect((doctorFindMany.mock.calls[0]?.[0] as any).select.password).toBeUndefined();

    await SearchDoctorsForAdmin("shivam");
    expect(doctorFindMany.mock.calls[1]?.[0]).toMatchObject({
      where: {
        OR: [
          { name: { contains: "shivam", mode: "insensitive" } },
          { username: { contains: "shivam", mode: "insensitive" } },
        ],
      },
    });
  });

  test("getDoctorInformation hides unlinked doctors from Hospital and scopes patientConditions", async () => {
    doctorFindFirst.mockResolvedValueOnce({
      id: 2,
      name: "Dr. Priya Patel",
      username: "dr.patel",
      patientConditions: [],
    });

    await getDoctorInformation({ id: 2, hospitalId: 9 });

    expect(doctorFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: 2,
        hospitals: { some: { id: 9 } },
      },
      select: {
        patientConditions: {
          where: { hospitalId: 9 },
        },
      },
    });
    expect(
      (doctorFindFirst.mock.calls[0]?.[0] as any).select.password,
    ).toBeUndefined();

    doctorFindFirst.mockResolvedValueOnce(null);
    await expect(
      getDoctorInformation({ id: 2, hospitalId: 9 }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  test("UpdateDoctorProfile updates supplied fields and handles 404/409 errors", async () => {
    const updated = await UpdateDoctorProfile(3, {
      yoe: 12,
      education: ["MBBS", "MD", "DM"],
      specializationId: 2,
      about: null,
    });

    expect(specializationFindUnique).toHaveBeenCalledWith({
      where: { id: 2 },
      select: { id: true },
    });
    expect(doctorUpdate).toHaveBeenCalledTimes(1);
    expect(doctorUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 3 },
      data: {
        yoe: 12,
        education: ["MBBS", "MD", "DM"],
        specializationId: 2,
        about: null,
      },
    });
    expect(
      (doctorUpdate.mock.calls[0]?.[0] as any).select.password,
    ).toBeUndefined();
    expect(updated).toMatchObject({ yoe: 12, specializationId: 2, about: null });

    specializationFindUnique.mockResolvedValueOnce(null);
    await expect(
      UpdateDoctorProfile(3, { specializationId: 999 }),
    ).rejects.toMatchObject({ statusCode: 404 });

    doctorUpdate.mockRejectedValueOnce({ code: "P2025" });
    await expect(
      UpdateDoctorProfile(999, { yoe: 5 }),
    ).rejects.toMatchObject({ statusCode: 404 });

    doctorUpdate.mockRejectedValueOnce({ code: "P2002" });
    await expect(
      UpdateDoctorProfile(3, { registrationNumber: "TAKEN-123" }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test("validates doctor schemas", () => {
    expect(
      DoctorSchema.safeParse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "Password123",
        hospitalId: 1,
        ...baseDoctorProfile,
      }).success,
    ).toBe(true);
    expect(
      DoctorSchema.safeParse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "weak",
        hospitalId: 1,
        ...baseDoctorProfile,
      }).success,
    ).toBe(false);
    expect(
      DoctorSchema.safeParse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "Password123",
        hospitalId: 1,
        ...baseDoctorProfile,
        education: ["INVALID_DEGREE"],
      }).success,
    ).toBe(false);
    expect(
      DoctorSchema.safeParse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "Password123",
        hospitalId: 1,
        ...baseDoctorProfile,
        yoe: -1,
      }).success,
    ).toBe(false);
    expect(
      AdminDoctorCreateSchema.parse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "Password123",
        hospitalId: 1,
        hospitalIds: [1, 2],
        yoe: "8",
        education: ["MBBS", "MD", "MBBS"],
        specializationId: "1",
        gender: "MALE",
        registrationNumber: "DMC-2018-49201",
        languages: ["English", "Hindi", "English"],
        contactEmail: "dr.shivam@alivepost.health",
        contactNumber: "9811011099",
      }),
    ).toEqual({
      name: "Dr. Shivam",
      username: "dr.shivam",
      password: "Password123",
      hospitalIds: [1, 2],
      yoe: 8,
      education: ["MBBS", "MD"],
      specializationId: 1,
      gender: "MALE",
      registrationNumber: "DMC-2018-49201",
      languages: ["English", "Hindi"],
      contactEmail: "dr.shivam@alivepost.health",
      contactNumber: "9811011099",
    });
    expect(
      DoctorSchema.safeParse({
        name: "Dr. Shivam",
        username: "dr.shivam",
        password: "Password123",
        hospitalId: 1,
        yoe: 8,
        education: ["MBBS"],
        specializationId: 1,
        gender: "MALE",
      }).success,
    ).toBe(false);
    expect(DoctorSelfUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      DoctorSelfUpdateSchema.safeParse({
        registrationNumber: null,
      }).success,
    ).toBe(false);
    expect(
      DoctorSelfUpdateSchema.safeParse({
        contactEmail: null,
        contactNumber: null,
      }).success,
    ).toBe(false);
    expect(
      DoctorSelfUpdateSchema.safeParse({
        yoe: 10,
        about: null,
        education: ["MBBS", "FELLOWSHIP"],
      }).success,
    ).toBe(true);
    expect(AdminDoctorUpdateSchema.safeParse({ doctorId: 1 }).success).toBe(false);
    expect(
      AdminDoctorUpdateSchema.safeParse({
        doctorId: "1",
        consultationFee: 1500,
        contactNumber: "9876543210",
      }).success,
    ).toBe(true);
    expect(
      DoctorLoginSchema.safeParse({
        username: "dr.shivam",
        password: "Password123",
      }).success,
    ).toBe(true);
    expect(DoctorAssignSchema.safeParse({}).success).toBe(false);
    expect(
      DoctorAssignSchema.safeParse({
        username: "dr.shivam",
        password: "Password123",
      }).success,
    ).toBe(true);
    expect(DoctorUnlinkSchema.safeParse({ doctorId: "2" }).success).toBe(true);
  });

  test("GetPublicDoctorProfileByUsername returns anonymized cured conditions without patient details", async () => {
    doctorFindFirst.mockResolvedValueOnce({
      id: 12,
      name: "Dr. Rajesh Sharma",
      username: "dr.sharma",
      ...baseDoctorProfile,
      specialization: {
        id: 1,
        name: "Internal Medicine",
        description: "Adult chronic and acute medical care",
      },
      hospitals: [
        {
          id: 1,
          name: "Apollo Care",
          address: "MG Road",
          helplineNumber: "1800123456",
        },
      ],
    });

    patientConditionGroupBy.mockResolvedValueOnce([
      { diseaseId: 10, status: "RECOVERED", _count: { id: 4 } },
      { diseaseId: 10, status: "STABLE", _count: { id: 2 } },
      { diseaseId: 11, status: "CRITICAL", _count: { id: 1 } },
    ]);

    diseaseFindMany.mockResolvedValueOnce([
      {
        id: 10,
        name: "Diabetes Mellitus Type 2",
        type: "CHRONIC",
        description: "Blood sugar regulation disorder",
      },
      {
        id: 11,
        name: "Hypertension",
        type: "CHRONIC",
        description: "Elevated blood pressure",
      },
    ]);

    const profile = await GetPublicDoctorProfileByUsername("dr.sharma");

    expect(profile.username).toBe("dr.sharma");
    expect((doctorFindFirst.mock.calls[0]?.[0] as any).select.password).toBeUndefined();
    expect((doctorFindFirst.mock.calls[0]?.[0] as any).select.patientConditions).toBeUndefined();
    expect(profile.stats).toEqual({
      totalCasesTreated: 7,
      totalCuredCases: 4,
      uniqueConditionsCured: 1,
      uniqueConditionsTreated: 2,
    });
    expect(profile.curedConditions).toEqual([
      {
        id: 10,
        name: "Diabetes Mellitus Type 2",
        type: "CHRONIC",
        description: "Blood sugar regulation disorder",
        curedCount: 4,
      },
    ]);
    expect(profile.treatedConditions).toHaveLength(2);

    doctorFindFirst.mockResolvedValueOnce(null);
    await expect(
      GetPublicDoctorProfileByUsername("missing.doc"),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

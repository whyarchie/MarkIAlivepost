import bcrypt from "bcrypt";
import prisma from "../../config/prisma";
import { COMMON_ERROR } from "../../constants/messages";
import { AppError } from "../../utils/AppError";
import jwtTokenSigner from "../../utils/jwttokensigner";
import type {
  AdminDoctorUpdateInput,
  DoctorAssignInput,
  DoctorCreateInput,
  DoctorLoginInput,
  DoctorSchemaCreate,
  DoctorSelfUpdateInput,
  DoctorUnlinkInput,
} from "./doctor.schema";

const DOCTOR_PUBLIC_SELECT = {
  id: true,
  name: true,
  username: true,
  yoe: true,
  about: true,
  profileImage: true,
  education: true,
  specializationId: true,
  specialization: {
    select: {
      id: true,
      name: true,
      description: true,
    },
  },
  gender: true,
  registrationNumber: true,
  languages: true,
  consultationFee: true,
  contactEmail: true,
  contactNumber: true,
} as const;

const DOCTOR_WITH_HOSPITALS_SELECT = {
  ...DOCTOR_PUBLIC_SELECT,
  hospitals: {
    select: {
      id: true,
      name: true,
    },
  },
} as const;

function buildDoctorTextFilter(name?: string) {
  const query = name?.trim() ?? "";
  if (!query) return {};

  return {
    OR: [
      {
        name: {
          contains: query,
          mode: "insensitive" as const,
        },
      },
      {
        username: {
          contains: query,
          mode: "insensitive" as const,
        },
      },
    ],
  };
}

async function ensureHospitalsExist(hospitalIds: number[]) {
  if (hospitalIds.length === 0) return;

  const found = await prisma.hospital.findMany({
    where: { id: { in: hospitalIds } },
    select: { id: true },
  });

  if (found.length !== hospitalIds.length) {
    throw new AppError(COMMON_ERROR.INVALID_HOSPITAL, 404);
  }
}

async function ensureSpecializationExists(specializationId: number) {
  const specialization = await prisma.specialization.findUnique({
    where: { id: specializationId },
    select: { id: true },
  });

  if (!specialization) {
    throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 404);
  }
}

export async function CreateDoctor(
  data: DoctorSchemaCreate | DoctorCreateInput,
) {
  const hospitalIds = Array.from(
    new Set("hospitalIds" in data ? data.hospitalIds : [data.hospitalId]),
  );

  await Promise.all([
    ensureHospitalsExist(hospitalIds),
    ensureSpecializationExists(data.specializationId),
  ]);

  const existing = await prisma.doctor.findUnique({
    where: { username: data.username },
    select: { id: true },
  });

  if (existing) {
    throw new AppError(
      "Doctor with this username already exists. Use /doctor/assign with the doctor's credentials to link an existing doctor.",
      409,
    );
  }

  try {
    return await prisma.doctor.create({
      data: {
        name: data.name,
        username: data.username,
        password: data.password,
        yoe: data.yoe,
        education: data.education,
        specializationId: data.specializationId,
        gender: data.gender,
        registrationNumber: data.registrationNumber,
        contactEmail: data.contactEmail,
        contactNumber: data.contactNumber,
        ...(data.about !== undefined ? { about: data.about } : {}),
        ...(data.profileImage !== undefined
          ? { profileImage: data.profileImage }
          : {}),
        ...(data.languages !== undefined ? { languages: data.languages } : {}),
        ...(data.consultationFee !== undefined
          ? { consultationFee: data.consultationFee }
          : {}),
        ...(hospitalIds.length > 0
          ? {
              hospitals: {
                connect: hospitalIds.map((id) => ({ id })),
              },
            }
          : {}),
      },
      select: DOCTOR_WITH_HOSPITALS_SELECT,
    });
  } catch (error: any) {
    if (error?.code === "P2002") {
      throw new AppError(
        "Doctor with this username, registration number, contact email, or contact number already exists",
        409,
      );
    }
    if (error?.code === "P2003") {
      throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 404);
    }
    throw error;
  }
}

export async function DoctorLogin(data: DoctorLoginInput) {
  const doctor = await prisma.doctor.findUnique({
    where: { username: data.username },
    select: {
      ...DOCTOR_WITH_HOSPITALS_SELECT,
      password: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!doctor) {
    throw new AppError("Invalid username or password", 401);
  }

  const verify = await bcrypt.compare(data.password, doctor.password);
  if (!verify) {
    throw new AppError("Invalid username or password", 401);
  }

  const token = jwtTokenSigner({ id: doctor.id, role: "Doctor" });
  const { password: _password, ...safeData } = doctor;

  return { safeData, token };
}

export async function GetDoctorProfile(doctorId: number) {
  const doctor = await prisma.doctor.findUnique({
    where: { id: doctorId },
    select: {
      ...DOCTOR_WITH_HOSPITALS_SELECT,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!doctor) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }

  return doctor;
}

export async function UpdateDoctorProfile(
  doctorId: number,
  data: DoctorSelfUpdateInput | Omit<AdminDoctorUpdateInput, "doctorId">,
) {
  if (data.specializationId !== undefined) {
    await ensureSpecializationExists(data.specializationId);
  }

  const updates = Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

  try {
    return await prisma.doctor.update({
      where: { id: doctorId },
      data: updates,
      select: {
        ...DOCTOR_WITH_HOSPITALS_SELECT,
        createdAt: true,
        updatedAt: true,
      },
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
    }
    if (error?.code === "P2002") {
      throw new AppError(
        "Username, registration number, contact email, or contact number is already in use",
        409,
      );
    }
    if (error?.code === "P2003") {
      throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 404);
    }
    throw error;
  }
}

export async function UpdateDoctorProfileImage(
  user: AuthUserType,
  doctorId: number,
  profileImage: string | null,
) {
  if (user.role === "Doctor" && user.id !== doctorId) {
    throw new AppError(
      "Doctors can only update their own profile picture",
      403,
    );
  }

  if (user.role === "Hospital") {
    const linked = await prisma.doctor.findFirst({
      where: {
        id: doctorId,
        hospitals: { some: { id: user.id } },
      },
      select: { id: true },
    });
    if (!linked) {
      throw new AppError(
        "Doctor not found or not linked to your hospital",
        404,
      );
    }
  } else if (user.role !== "Admin" && user.role !== "Doctor") {
    throw new AppError("You do not have permission to perform this action", 403);
  }

  return UpdateDoctorProfile(doctorId, { profileImage });
}

export async function AssignDoctorToHospital(
  hospitalId: number,
  data: DoctorAssignInput,
  options: { requirePassword?: boolean } = { requirePassword: true },
) {
  const requirePassword = options.requirePassword ?? true;

  if (requirePassword && !data.password) {
    throw new AppError(
      "Doctor password is required to link an existing doctor",
      400,
    );
  }

  await ensureHospitalsExist([hospitalId]);

  const doctor = await prisma.doctor.findFirst({
    where: {
      ...(data.doctorId !== undefined ? { id: data.doctorId } : {}),
      ...(data.username !== undefined ? { username: data.username } : {}),
    },
    select: {
      id: true,
      password: true,
      hospitals: {
        where: { id: hospitalId },
        select: { id: true },
      },
    },
  });

  if (!doctor) {
    throw new AppError(
      requirePassword
        ? "Invalid username or password"
        : COMMON_ERROR.INVALID_DOCTOR,
      requirePassword ? 401 : 404,
    );
  }

  if (requirePassword) {
    const passwordMatches = await bcrypt.compare(
      data.password!,
      doctor.password,
    );
    if (!passwordMatches) {
      throw new AppError("Invalid username or password", 401);
    }
  }

  if (doctor.hospitals.length > 0) {
    throw new AppError("Doctor is already associated with this hospital", 409);
  }

  return prisma.doctor.update({
    where: { id: doctor.id },
    data: {
      hospitals: {
        connect: { id: hospitalId },
      },
    },
    select: DOCTOR_WITH_HOSPITALS_SELECT,
  });
}

export async function RemoveDoctorFromHospital(
  hospitalId: number,
  data: DoctorUnlinkInput,
) {
  const doctor = await prisma.doctor.findFirst({
    where: {
      id: data.doctorId,
      hospitals: {
        some: { id: hospitalId },
      },
    },
    select: { id: true },
  });

  if (!doctor) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }

  return prisma.doctor.update({
    where: { id: doctor.id },
    data: {
      hospitals: {
        disconnect: { id: hospitalId },
      },
    },
    select: DOCTOR_WITH_HOSPITALS_SELECT,
  });
}

export async function GetDoctorByHostpialId(id: number) {
  const result = await prisma.doctor.findMany({
    where: {
      hospitals: {
        some: { id },
      },
    },
    select: DOCTOR_PUBLIC_SELECT,
    orderBy: {
      name: "asc",
    },
  });
  return result;
}

export async function GetAllDoctorsForAdmin() {
  return prisma.doctor.findMany({
    select: {
      ...DOCTOR_WITH_HOSPITALS_SELECT,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: {
      name: "asc",
    },
  });
}

export async function SearchDoctorsForAdmin(name?: string) {
  return prisma.doctor.findMany({
    where: buildDoctorTextFilter(name),
    select: {
      ...DOCTOR_WITH_HOSPITALS_SELECT,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { name: "asc" },
  });
}

export async function SearchDoctorForHospital({
  name,
  id,
}: {
  name?: string;
  id: number;
}) {
  return prisma.doctor.findMany({
    where: {
      hospitals: {
        some: { id },
      },
      ...buildDoctorTextFilter(name),
    },
    select: {
      ...DOCTOR_PUBLIC_SELECT,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { name: "asc" },
  });
}

export async function getDoctorInformation({
  id,
  hospitalId,
}: {
  id: number;
  hospitalId?: number;
}) {
  const doctor = await prisma.doctor.findFirst({
    where: {
      id,
      ...(hospitalId !== undefined
        ? {
            hospitals: {
              some: { id: hospitalId },
            },
          }
        : {}),
    },
    select: {
      ...DOCTOR_PUBLIC_SELECT,
      ...(hospitalId === undefined
        ? {
            hospitals: {
              select: {
                id: true,
                name: true,
              },
            },
          }
        : {}),
      patientConditions: {
        ...(hospitalId !== undefined
          ? {
              where: {
                hospitalId,
              },
            }
          : {}),
        select: {
          patient: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  });
  if (!doctor) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }
  return doctor;
}

export async function GetPublicDoctorProfileByUsername(username: string) {
  const normalizedUsername = username.trim();
  if (!normalizedUsername) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }

  const doctor = await prisma.doctor.findFirst({
    where: {
      username: {
        equals: normalizedUsername,
        mode: "insensitive",
      },
    },
    select: {
      ...DOCTOR_PUBLIC_SELECT,
      hospitals: {
        select: {
          id: true,
          name: true,
          userId: true,
          logoUrl: true,
          address: true,
          helplineNumber: true,
        },
        orderBy: { name: "asc" },
      },
    },
  });

  if (!doctor) {
    throw new AppError("Doctor profile not found", 404);
  }

  // Fetch published articles separately so a pending blog migration never
  // breaks the public doctor profile.
  let blogPosts: Array<{
    id: number;
    slug: string;
    title: string;
    summary: string;
    images: string[];
    publishedAt: Date | null;
    createdAt: Date;
    disease: {
      id: number;
      name: string;
      type: "CHRONIC" | "ACUTE";
    } | null;
  }> = [];

  try {
    blogPosts = await prisma.blogPost.findMany({
      where: {
        doctorId: doctor.id,
        published: true,
      },
      select: {
        id: true,
        slug: true,
        title: true,
        summary: true,
        images: true,
        publishedAt: true,
        createdAt: true,
        disease: {
          select: {
            id: true,
            name: true,
            type: true,
          },
        },
      },
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
      take: 10,
    });
  } catch (err: any) {
    if (err?.code === "P2022") {
      const postsWithoutDisease = await prisma.blogPost.findMany({
        where: {
          doctorId: doctor.id,
          published: true,
        },
        select: {
          id: true,
          slug: true,
          title: true,
          summary: true,
          images: true,
          publishedAt: true,
          createdAt: true,
        },
        orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
        take: 10,
      });
      blogPosts = postsWithoutDisease.map((post) => ({
        ...post,
        disease: null,
      }));
    } else if (err?.code !== "P2021") {
      throw err;
    }
  }

  // Fetch published health-tip videos separately so a pending video migration
  // never breaks the public doctor profile.
  let videos: Array<{
    id: number;
    title: string;
    description: string | null;
    topic: string | null;
    sourceType: "UPLOAD" | "LINK";
    videoUrl: string;
    thumbnailUrl: string | null;
    durationSec: number | null;
    hospitalId: number | null;
    hospital: {
      id: number;
      name: string;
      userId: string;
    } | null;
    diseaseId: number | null;
    disease: {
      id: number;
      name: string;
      type: "CHRONIC" | "ACUTE";
    } | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  try {
    videos = await prisma.doctorVideo.findMany({
      where: {
        doctorId: doctor.id,
        published: true,
      },
      select: {
        id: true,
        title: true,
        description: true,
        topic: true,
        sourceType: true,
        videoUrl: true,
        thumbnailUrl: true,
        durationSec: true,
        hospitalId: true,
        hospital: {
          select: {
            id: true,
            name: true,
            userId: true,
          },
        },
        diseaseId: true,
        disease: {
          select: {
            id: true,
            name: true,
            type: true,
          },
        },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 24,
    });
  } catch (err: any) {
    if (err?.code === "P2022") {
      const legacyVideos = await prisma.doctorVideo.findMany({
        where: {
          doctorId: doctor.id,
          published: true,
        },
        select: {
          id: true,
          title: true,
          description: true,
          topic: true,
          sourceType: true,
          videoUrl: true,
          thumbnailUrl: true,
          durationSec: true,
          diseaseId: true,
          disease: {
            select: {
              id: true,
              name: true,
              type: true,
            },
          },
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 24,
      });
      videos = legacyVideos.map((v) => ({
        ...v,
        hospitalId: null,
        hospital: null,
      }));
    } else if (err?.code !== "P2021") {
      throw err;
    }
  }

  // Aggregate condition counts strictly by diseaseId + status so no patient
  // rows, identifiers, or clinical dates are ever queried or exposed.
  const conditionGroups = await prisma.patientCondition.groupBy({
    by: ["diseaseId", "status"],
    where: { doctorId: doctor.id },
    _count: { id: true },
  });

  const countsByDisease = new Map<
    number,
    { curedCount: number; totalCount: number }
  >();
  let totalCasesTreated = 0;
  let totalCuredCases = 0;

  for (const row of conditionGroups) {
    const count = row._count.id;
    totalCasesTreated += count;
    if (row.status === "RECOVERED") {
      totalCuredCases += count;
    }

    const current = countsByDisease.get(row.diseaseId) ?? {
      curedCount: 0,
      totalCount: 0,
    };
    current.totalCount += count;
    if (row.status === "RECOVERED") {
      current.curedCount += count;
    }
    countsByDisease.set(row.diseaseId, current);
  }

  const diseaseIds = Array.from(countsByDisease.keys());
  const diseases = diseaseIds.length
    ? await prisma.disease.findMany({
        where: { id: { in: diseaseIds } },
        select: {
          id: true,
          name: true,
          type: true,
          description: true,
        },
      })
    : [];

  const treatedConditions = diseases
    .map((disease) => {
      const counts = countsByDisease.get(disease.id) ?? {
        curedCount: 0,
        totalCount: 0,
      };
      return {
        ...disease,
        curedCount: counts.curedCount,
        totalCount: counts.totalCount,
      };
    })
    .sort(
      (a, b) =>
        b.curedCount - a.curedCount ||
        b.totalCount - a.totalCount ||
        a.name.localeCompare(b.name),
    );

  const curedConditions = treatedConditions
    .filter((item) => item.curedCount > 0)
    .map(({ totalCount: _totalCount, ...item }) => item);

  return {
    ...doctor,
    blogPosts,
    videos,
    stats: {
      totalCasesTreated,
      totalCuredCases,
      uniqueConditionsCured: curedConditions.length,
      uniqueConditionsTreated: treatedConditions.length,
    },
    curedConditions,
    treatedConditions,
  };
}

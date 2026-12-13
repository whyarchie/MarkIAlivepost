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

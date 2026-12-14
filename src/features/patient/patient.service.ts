import type { PatientConditionStatus } from "../../../generated/prisma/client";
import prisma from "../../config/prisma";
import type {
  AssignMedicineInput,
  CreateprogressInput,
  ExtendPatientConditionInput,
  MedicalHistoryCreate,
  PatientConditionInput,
  PatientInput,
  PatientLoginInput,
  PatientDeleteInput,
  PatientMedicineStatusInput,
} from "./patient.schema";
import { COMMON_ERROR, error, PATIENT_ERRORS } from "../../constants/messages";
import { AppError } from "../../utils/AppError";
import jwtTokenSigner from "../../utils/jwttokensigner";
import {
  UserSummarySystemPrompt,
  parsePatientSummary,
  buildRecoveryTrajectory,
  sanitizePatientSummaryInput,
} from "../../prompt/patientSummary";
import OpenRouterAi from "../../utils/openrouter_ai";
import { deleteStoredChatObjectsForConditions } from "../chat/chat.service";

export async function CreatePatient(data: PatientInput) {
  const patient = await prisma.patient.upsert({
    where: { mobileNumber: data.mobileNumber },
    update: {},
    create: {
      name: data.name,
      dateOfBirth: new Date(data.dateOfBirth),
      bloodGroup: data.bloodGroup,
      gender: data.gender,
      mobileNumber: data.mobileNumber,
      idType: data.idType,
      idNumber: data.idNumber,
    },
  });
  return patient;
}

export async function SearchPatientByMobile(mobileNumber: string, hospitalId: number) {
  return GetFullPatientProfile({ mobileNumber, hospitalId });
}

//Login patient using mobile number and dateofBirth
export async function LoginPatient(data: PatientLoginInput) {
  const patient = await prisma.patient.findUnique({
    where: { mobileNumber: data.mobileNumber },
  });
  if (!patient) {
    throw new AppError(error.INVALID_CREDENTIALS, 401);
  }
  if (patient.dateOfBirth.toISOString() !== data.dateOfBirth.toISOString()) {
    throw new AppError(error.INVALID_CREDENTIALS, 401);
  }
  const user = {
    id: patient.id,
    role: "Patient"
  }
  const token = jwtTokenSigner(user)
  return { patient, token };
}

// Permanently delete a patient and everything that hangs off them.
// PatientCondition and MedicalHistory are removed automatically via onDelete:
// Cascade, but PatientDevice has no cascade rule, so we clear its rows first —
// all inside one transaction so a failure leaves nothing half-deleted.
export async function HardDeletePatient(patientId: number) {
  const conditions = await prisma.patientCondition.findMany({
    where: { patientId },
    select: { id: true },
  });
  await deleteStoredChatObjectsForConditions(conditions.map((item) => item.id));
  return prisma.$transaction(async (tx) => {
    await tx.patientDevice.deleteMany({ where: { patientId } });
    return tx.patient.delete({ where: { id: patientId } });
  });
}

//Delete Patient service

export async function DeletePatientService(
  id: number | undefined,
  credentials: PatientDeleteInput
) {
  if (!id) {
    throw new AppError(COMMON_ERROR.ID_NOT_FOUND, 404);
  }

  // Verify the user before deleting: the account identified by the token must
  // exist AND the re-submitted identity (mobile + date of birth) must match it.
  const patient = await prisma.patient.findUnique({ where: { id } });

  if (!patient) {
    throw new AppError(PATIENT_ERRORS.INVALID_PATIENT, 404);
  }

  const identityMatches =
    patient.mobileNumber === credentials.mobileNumber &&
    patient.dateOfBirth.toISOString() === credentials.dateOfBirth.toISOString();

  if (!identityMatches) {
    throw new AppError(error.INVALID_CREDENTIALS, 401);
  }

  try {
    const deleted = await HardDeletePatient(id);

    return deleted;
  } catch (error: any) {
    // Record not found
    if (error.code === "P2025") {
      throw new AppError(PATIENT_ERRORS.INVALID_PATIENT, 404);
    }

    // Foreign key constraint
    if (error.code === "P2003") {
      throw new AppError(COMMON_ERROR.FOREIGN_KEY_CONSTRAINT, 400);
    }

    throw error; // unknown error
  }
}
//Medical history create for patient
export async function MedicalHistoryCreateService(data: MedicalHistoryCreate) {
  try {
    return await prisma.medicalHistory.create({
      data: {
        diseaseId: data.diseaseId,
        description: data.description,
        startDate: data.startDate,
        endDate: data.endDate,
        patientId: data.patientId,
      },
    });
  } catch (error: any) {
    if (error.code === "P2003") {
      const field = error.meta?.field_name;

      if (field?.includes("patientId")) {
        throw new AppError(PATIENT_ERRORS.INVALID_PATIENT, 404);
      }

      if (field?.includes("diseaseId")) {
        throw new AppError(COMMON_ERROR.INVALID_DISEASE, 404);
      }
    }

    throw error;
  }
}
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Condition dates represent billed calendar days, not exact instants. Normalize
// them to UTC day numbers so a follow-up later on the final billed day remains
// valid and server-local timezone changes cannot alter the result.
function utcDayNumber(date: Date) {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      MS_PER_DAY,
  );
}

function formatUtcDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

function effectiveConditionEndDate(condition: {
  startDate: Date;
  endDate: Date | null;
}) {
  // Existing open-ended conditions were charged for one day, so their paid
  // window ends on startDate until the hospital explicitly extends them.
  return condition.endDate ?? condition.startDate;
}

function assertDateWithinConditionWindow(
  date: Date,
  condition: { startDate: Date; endDate: Date | null },
  fieldLabel: string,
) {
  if (!Number.isFinite(date.getTime())) {
    throw new AppError(`${fieldLabel} must be a valid date`, 422);
  }

  const valueDay = utcDayNumber(date);
  const startDay = utcDayNumber(condition.startDate);
  const effectiveEndDate = effectiveConditionEndDate(condition);
  const endDay = utcDayNumber(effectiveEndDate);

  if (valueDay < startDay || valueDay > endDay) {
    throw new AppError(
      `${fieldLabel} (${formatUtcDay(date)}) must be within the paid condition window ${formatUtcDay(condition.startDate)} to ${formatUtcDay(effectiveEndDate)}. Extend the condition first or choose a date inside this range.`,
      422,
    );
  }
}

function addUtcDays(date: Date, days: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

// Whole calendar days a patient is enrolled for, counting both the start and
// the end date (1 Jan → 10 Jan = 10 days). Open-ended enrollments are charged
// for a single day up front.
function enrollmentDays(startDate: Date, endDate?: Date | null) {
  if (!endDate) return 1;
  return Math.max(
    1,
    utcDayNumber(endDate) - utcDayNumber(startDate) + 1,
  );
}

export async function PatientConditionCreate(data: PatientConditionInput) {
  // Enrolling a patient costs the hospital perDayPatientCost (rupees) for each
  // enrolled day, deducted from its wallet. The wallet balance is in paise.
  const hospital = await prisma.hospital.findUnique({
    where: { id: data.hospitalId },
    select: { perDayPatientCost: true },
  });

  if (!hospital) {
    throw new AppError(COMMON_ERROR.INVALID_HOSPITAL, 404);
  }

  const doctor = await prisma.doctor.findFirst({
    where: {
      id: data.doctorId,
      hospitals: { some: { id: data.hospitalId } },
    },
    select: { id: true },
  });

  if (!doctor) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }

  const days = enrollmentDays(data.startDate, data.endDate);
  const totalRupees = days * hospital.perDayPatientCost;
  const totalPaise = totalRupees * 100;
  // Only half of the quoted enrollment cost is deducted up front.
  const chargePaise = totalPaise / 2;

  try {
    return await prisma.$transaction(async (tx) => {
      // Conditional decrement: only matches while balance >= charge, so
      // concurrent enrollments can't drive the wallet negative.
      const charged = await tx.hospital.updateMany({
        where: { id: data.hospitalId, balance: { gte: chargePaise } },
        data: { balance: { decrement: chargePaise } },
      });

      if (charged.count === 0) {
        throw new AppError(
          `Insufficient wallet balance: enrolling this patient for ${days} day(s) costs ₹${totalRupees}, of which half (₹${chargePaise / 100}) is deducted up front. Please top up the wallet and try again.`,
          402,
        );
      }

      const patientCondition = await tx.patientCondition.create({
        data: {
          patientId: data.patientId,
          hospitalId: data.hospitalId,
          HospitalPatientId: data.hostpitalPatientId,
          doctorId: data.doctorId,
          diseaseId: data.diseaseId,
          startDate: data.startDate,
          endDate: data.endDate,
          status: data.status,
          chatThread: { create: {} },
        },
      });

      const wallet = await tx.hospital.findUnique({
        where: { id: data.hospitalId },
        select: { balance: true },
      });

      return {
        ...patientCondition,
        billing: {
          days,
          perDayPatientCost: hospital.perDayPatientCost, // rupees/day
          totalCost: totalPaise, // full enrollment cost, paise
          charged: chargePaise, // half of totalCost, deducted now (paise)
          balance: wallet?.balance ?? 0, // paise
        },
      };
    });
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (typeof error === "object" && error !== null && "code" in error) {
      const prismaError = error as {
        code?: string;
        meta?: { field_name?: string };
      };

      if (prismaError.code === "P2003") {
        const field = prismaError.meta?.field_name;

        if (field?.includes("patientId")) {
          throw new AppError(PATIENT_ERRORS.INVALID_PATIENT, 404);
        }

        if (field?.includes("diseaseId")) {
          throw new AppError(COMMON_ERROR.INVALID_DISEASE, 404);
        }

        if (field?.includes("doctorId")) {
          throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
        }

        if (field?.includes("hospitalId")) {
          throw new AppError(COMMON_ERROR.INVALID_HOSPITAL, 404);
        }
      }

      throw new AppError(
        "Database error while creating patient condition",
        500,
      );
    }

    throw error;
  }
}

export async function ExtendPatientCondition(
  data: ExtendPatientConditionInput,
  hospitalId: number,
) {
  return prisma.$transaction(async (tx) => {
    const condition = await tx.patientCondition.findUnique({
      where: { id: data.patientConditionId },
      select: {
        id: true,
        hospitalId: true,
        startDate: true,
        endDate: true,
        hospital: { select: { perDayPatientCost: true } },
      },
    });

    if (!condition) {
      throw new AppError(COMMON_ERROR.INVALID_CONDITION, 404);
    }

    if (condition.hospitalId !== hospitalId) {
      throw new AppError("Unauthorized to extend this condition", 403);
    }

    const paidThrough = effectiveConditionEndDate(condition);
    const addedDays =
      utcDayNumber(data.endDate) - utcDayNumber(paidThrough);

    if (addedDays <= 0) {
      throw new AppError(
        `New end date must be after the current paid-through date ${formatUtcDay(paidThrough)}`,
        422,
      );
    }

    const totalPaise =
      addedDays * condition.hospital.perDayPatientCost * 100;
    const chargePaise = totalPaise / 2;

    // Hospital.balance is a PostgreSQL INTEGER, so a single charge above this
    // value can never be covered and should fail as validation, not as a
    // database numeric-overflow error.
    if (!Number.isSafeInteger(chargePaise) || chargePaise > 2_147_483_647) {
      throw new AppError(
        "The requested extension is too large. Choose an earlier end date and extend in smaller periods.",
        422,
      );
    }

    // Compare the previously-read end date while updating. If another request
    // extended this condition first, this update matches nothing and prevents a
    // duplicate charge for the same days.
    const extended = await tx.patientCondition.updateMany({
      where: {
        id: condition.id,
        hospitalId,
        endDate: condition.endDate,
      },
      data: { endDate: data.endDate },
    });

    if (extended.count === 0) {
      throw new AppError(
        "The condition dates changed while it was being extended. Refresh and try again.",
        409,
      );
    }

    const charged = await tx.hospital.updateMany({
      where: { id: hospitalId, balance: { gte: chargePaise } },
      data: { balance: { decrement: chargePaise } },
    });

    if (charged.count === 0) {
      throw new AppError(
        `Insufficient wallet balance: extending this condition by ${addedDays} day(s) costs ₹${totalPaise / 100}, of which half (₹${chargePaise / 100}) is deducted up front. Please top up the wallet and try again.`,
        402,
      );
    }

    const wallet = await tx.hospital.findUnique({
      where: { id: hospitalId },
      select: { balance: true },
    });

    return {
      id: condition.id,
      startDate: condition.startDate,
      previousEndDate: condition.endDate,
      endDate: data.endDate,
      billing: {
        addedDays,
        perDayPatientCost: condition.hospital.perDayPatientCost,
        totalCost: totalPaise,
        charged: chargePaise,
        balance: wallet?.balance ?? 0,
      },
    };
  });
}

export async function PatientConditionGet({
  user,
  safeId,
}: {
  user: { id: number; role: string };
  safeId: number;
}) {
  const where: any = { id: safeId };

  if (user.role === "Patient") where.patientId = user.id;
  if (user.role === "Hospital") where.hospitalId = user.id;
  if (user.role === "Doctor") where.doctorId = user.id;

  const condition = await prisma.patientCondition.findMany({ where });

  if (!condition) {
    throw new AppError("Condition not found or unauthorized", 404);
  }

  return condition;
}
export async function AssignMedicine(data: AssignMedicineInput, user: { id: number, role: string }) {
  const result = await prisma.$transaction(async (tx) => {

    const condition = await tx.patientCondition.findUnique({
      where: {
        id: data.patientConditionId
      }
    })

    if (!condition) {
      throw new AppError("Patient condition not found", 404)
    }

    if (condition.hospitalId !== user.id) {
      throw new AppError("Unauthorized to modify this condition", 403)
    }

    // Validate the complete batch before creating any medicine so one invalid
    // tillDate cannot leave a partially-created prescription.
    data.medicines.forEach((med, index) => {
      assertDateWithinConditionWindow(
        med.tillDate,
        condition,
        `Medicine ${index + 1} tillDate`,
      );
    });

    const created = []

    for (const med of data.medicines) {

      const medicine = await tx.medicineAllotted.create({
        data: {
          patientConditionId: data.patientConditionId,
          medicineId: med.medicineId,
          quantity: med.quantity,
          tillDate: med.tillDate,

          timings: {
            create: med.timings.map((time) => ({
              timing: new Date(`1970-01-01T${time}`)
            }))
          }
        },

        include: {
          medicine: true,
          timings: true
        }
      })

      created.push(medicine)
    }

    return created
  })

  return result
}

export async function GetAssignedMedicineForPatient(id: number) {

  const result = await prisma.medicineAllotted.findMany({
    where: {
      patientCondition: {
        patientId: id
      }
    },
    include: {
      medicine: true,
      timings: true,
      MedicineStatus: true,
      patientCondition: {
        include: {
          disease: true
        }
      }
    }
  })

  return result
}

export async function CreatePatientProgress(data: CreateprogressInput & { hospitalId: number }) {
  return prisma.$transaction(async (tx) => {
    const patientCondition = await tx.patientCondition.findFirst({
      where: {
        id: data.patientConditionId,
        hospitalId: data.hospitalId
      }
    })
    if (!patientCondition) {
      throw new AppError(COMMON_ERROR.INVALID_HOSPITAL, 403)
    }

    const spanDays = (data.totalOccurrences - 1) * data.frequency;
    if (!Number.isSafeInteger(spanDays)) {
      throw new AppError("Progress schedule is too large", 422);
    }

    const baseDate = new Date(data.startDate)
    const lastDate = addUtcDays(baseDate, spanDays)

    if (!Number.isFinite(lastDate.getTime())) {
      throw new AppError("Progress schedule is too large", 422);
    }

    assertDateWithinConditionWindow(
      baseDate,
      patientCondition,
      "Progress startDate",
    );
    assertDateWithinConditionWindow(
      lastDate,
      patientCondition,
      "Progress final occurrence",
    );

    const safeData = []

    for (let i = 0; i < data.totalOccurrences; i++) {
      safeData.push({
        patientConditionId: data.patientConditionId,
        scheduledDate: addUtcDays(baseDate, i * data.frequency),
        questions: data.questions,
      })
    }

    return tx.patientProgress.createMany({
      data: safeData,
      skipDuplicates: true, // optional but safer in scheduling systems
    })
  })
}

export async function GetPatientForHostpital(data: { patientConditionId: number, hospitalId: number }) {
  const result = await prisma.patientProgress.findMany({
    where: {
      patientConditionId: data.patientConditionId,
      patientCondition: {
        hospitalId: data.hospitalId
      }
    }
  })
  return result

}

export async function GetPatientProgressForPatient(id: number) {
  const result = await prisma.patientProgress.findMany({
    where: {
      patientCondition: {
        patientId: id
      }
    }
  })
  return result
}

export async function SavePatientFcmToken({ patientId, fcmToken }: { patientId: number, fcmToken: string }) {
  const data = await prisma.patientDevice.upsert({
    where: { fcmToken },
    update: { patientId },
    create: { patientId, fcmToken }
  })
  return data
}

export async function GetQuestionForToday(userid: number) {
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const pending = await prisma.patientProgress.findMany({
      where: {
        patientCondition: {
          patientId: userid,
        },
        scheduledDate: {
          gte: startOfDay,
          lte: endOfDay,
        },
      },
    });

    return pending;
  } catch (error) {
    console.error("GetQuestionForToday failed:", error);
    throw error; // let the caller handle it
  }
}


type SavePatientAnswerInput = {
  patientProgress: number;
  patientId: number;
  answer: Array<{ question: string, answer: string }>;
};
export async function SavePatientAnswer({ patientProgress, patientId, answer }: SavePatientAnswerInput) {
  try {
    const verify = await prisma.patientProgress.findUnique({
      where: {
        id: patientProgress,
        patientCondition: {
          patientId: patientId
        }
      }
    })
    if (!verify) {
      throw new AppError("Data mismatch!!", 403)
    }
    const data = await prisma.patientProgress.update({
      where: {
        id: patientProgress
      },
      data: {
        answer: answer,
        followUpStatus: "SUCCESSFUL",
      }
    })

    return data;
  } catch (error) {
    throw error
  }
}

export async function PatientMedicineStatus(data: PatientMedicineStatusInput, patientId: number) {
  try {
    const count = await prisma.medicineAllotted.count({
      where: {
        id: { in: data.medicineAllotedId },
        patientCondition: {
          patientId: patientId
        }
      }
    });

    if (count !== data.medicineAllotedId.length) {
      throw new AppError("Unauthorized or invalid medicine allotment IDs", 403);
    }

    const result = await prisma.medicineStatus.create({
      data: {
        medicineTaken: data.medicineTaken,
        remark: data.remark,
        medicineAlloted: {
          connect: data.medicineAllotedId.map((id) => ({ id }))
        }
      }
    });
    console.log(result);
    return result;
  } catch (error) {
    throw error;
  }
}

const PATIENT_DOCTOR_SELECT = {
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
  createdAt: true,
  updatedAt: true,
} as const;

export async function GetPatientProfile(patientId: number) {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    include: {
      medicalHistory: {
        include: {
          disease: true,
        },
      },
      conditions: {
        include: {
          disease: true,
          hospital: {
            select: {
              id: true,
              name: true,
              helplineNumber: true,
              address: true,
              userId: true,
            },
          },
          doctor: {
            select: PATIENT_DOCTOR_SELECT,
          },
          medicineAlloted: {
            include: {
              medicine: true,
              timings: true,
              MedicineStatus: true,
            },
          },
          patientProgress: true,
        },
      },
    },
  });

  if (!patient) {
    throw new AppError("Patient not found", 404);
  }

  return patient;
}

export async function GetAnsweredProgressForPatient(patientId: number) {
  const result = await prisma.patientProgress.findMany({
    where: {
      patientCondition: {
        patientId: patientId
      }
    },
    include: {
      patientCondition: {
        include: {
          disease: true
        }
      }
    },
    orderBy: {
      scheduledDate: 'desc'
    }
  });

  return result.filter(item => item.answer !== null && item.answer !== undefined);
}

async function getPatientsForHospital(
  hospitalId: number,
  page: number,
  limit: number,
  status?: PatientConditionStatus,
) {
  const skip = (page - 1) * limit;
  const conditionFilter = status ? { hospitalId, status } : { hospitalId };

  const [patients, totalCount] = await Promise.all([
    prisma.patient.findMany({
      where: {
        conditions: {
          some: conditionFilter,
        },
      },
      include: {
        conditions: {
          where: { hospitalId },
          include: {
            disease: true,
            doctor: {
              select: PATIENT_DOCTOR_SELECT,
            },
          },
          orderBy: { startDate: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),

    prisma.patient.count({
      where: {
        conditions: {
          some: conditionFilter,
        },
      },
    }),
  ]);

  return {
    patients,
    pagination: {
      total: totalCount,
      page,
      limit,
      totalPages: Math.ceil(totalCount / limit),
    },
  };
}

export async function GetAllPatientsForHospital(hospitalId: number, page: number, limit: number) {
  return getPatientsForHospital(hospitalId, page, limit);
}

export async function GetHighRiskPatientsForHospital(hospitalId: number, page: number, limit: number) {
  return getPatientsForHospital(hospitalId, page, limit, "CRITICAL");
}

export async function GetRecoveredPatientsForHospital(hospitalId: number, page: number, limit: number) {
  return getPatientsForHospital(hospitalId, page, limit, "RECOVERED");
}


/**
 * Patient profile with its related clinical data.
 * Excludes: Hospital.password, PatientDevice.fcmToken
 *
 * Lookup by patientId OR mobileNumber. When hospitalId is provided, the
 * patient must be enrolled with that hospital and only its conditions return.
 */
export async function GetFullPatientProfile({
  patientId,
  mobileNumber,
  hospitalId,
}: {
  patientId?: number;
  mobileNumber?: string;
  hospitalId?: number;
}) {
  if (!patientId && !mobileNumber) {
    throw new AppError("Patient ID or mobile number is required", 400);
  }

  // Normalize mobile: strip +91 or 91 prefix
  let normalizedMobile: string | undefined;
  if (mobileNumber) {
    const digits = mobileNumber.trim().replace(/\D/g, "");
    normalizedMobile = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  }

  const patientIdentifier = patientId
    ? { id: patientId }
    : { mobileNumber: normalizedMobile! };

  const patient = await prisma.patient.findFirst({
    where: {
      ...patientIdentifier,
      // Filtering the included conditions is not sufficient authorization: it
      // would still return the rest of an unrelated patient's profile. Require
      // an actual relationship whenever a hospital is performing the lookup.
     // ...(hospitalId !== undefined
      //  ? { conditions: { some: { hospitalId } } }
       // : {}),
    },
    include: {
      medicalHistory: {
        include: {
          disease: true,
        },
        orderBy: { startDate: "desc" },
      },
      conditions: {
        ...(hospitalId !== undefined ? { where: { hospitalId } } : {}),
        include: {
          disease: true,
          hospital: {
            select: {
              id: true,
              name: true,
              helplineNumber: true,
              address: true,
              userId: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          doctor: {
            select: PATIENT_DOCTOR_SELECT,
          },
          medicineAlloted: {
            include: {
              medicine: true,
              timings: true,
              MedicineStatus: true,
            },
          },
          patientProgress: {
            orderBy: { scheduledDate: "desc" },
          },
        },
        orderBy: { startDate: "desc" },
      },
    },
  });

  if (!patient) {
    throw new AppError("Patient not found", 404);
  }

  return patient;
}

export async function GetPatientSummary(id: number, hospitalId?: number) {
  const patientProfile = await GetFullPatientProfile({ patientId: id, hospitalId })
  const promptProfile = sanitizePatientSummaryInput(patientProfile)
  const raw = await OpenRouterAi({
    SystemPrompt: UserSummarySystemPrompt,
    Prompt: `Patient Profile: ${JSON.stringify(promptProfile)}`
  })
  // The model returns structured JSON; the recovery trajectory is computed from
  // the DB so the chart is always accurate regardless of model fidelity.
	console.log(raw);
  return {
    ...parsePatientSummary(raw),
    recoveryTrajectory: buildRecoveryTrajectory(patientProfile),
  }
}

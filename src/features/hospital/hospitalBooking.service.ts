import { randomBytes } from "node:crypto";
import prisma from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import {
  parseStrictIsoDate,
  type HospitalBookingListQuery,
  type HospitalBookingUpdateStatusInput,
  type PublicBookingCreateInput,
} from "./hospitalBooking.schema";

const BOOKING_INCLUDE = {
  doctor: {
    select: {
      id: true,
      name: true,
      username: true,
      specialization: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  patient: {
    select: {
      id: true,
      name: true,
      mobileNumber: true,
    },
  },
} as const;

async function generateBookingCode(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = `BK-${randomBytes(3).toString("hex").toUpperCase()}`;
    const existing = await prisma.hospitalBooking.findUnique({
      where: { bookingCode: code },
      select: { id: true },
    });
    if (!existing) return code;
  }
  return `BK-${Date.now().toString(36).toUpperCase()}`;
}

export async function createPublicHospitalBooking(
  identifier: string,
  input: PublicBookingCreateInput,
) {
  const normalized = identifier.trim();
  if (!normalized) {
    throw new AppError("Hospital not found", 404);
  }

  const numericId = /^\d+$/.test(normalized) ? Number(normalized) : null;
  const hospital = await prisma.hospital.findFirst({
    where:
      numericId && Number.isSafeInteger(numericId) && numericId > 0
        ? {
            OR: [
              { id: numericId },
              { userId: { equals: normalized, mode: "insensitive" } },
            ],
          }
        : {
            userId: { equals: normalized, mode: "insensitive" },
          },
    select: {
      id: true,
      name: true,
      userId: true,
      helplineNumber: true,
      address: true,
    },
  });

  if (!hospital) {
    throw new AppError("Hospital not found", 404);
  }

  let selectedDoctor: {
    id: number;
    name: string;
    username: string;
  } | null = null;

  if (input.doctorId !== undefined && input.doctorId !== null) {
    selectedDoctor = await prisma.doctor.findFirst({
      where: {
        id: input.doctorId,
        hospitals: { some: { id: hospital.id } },
      },
      select: {
        id: true,
        name: true,
        username: true,
      },
    });
    if (!selectedDoctor) {
      throw new AppError(
        "Selected doctor is not affiliated with this hospital",
        404,
      );
    }
  }

  const preferredDate = parseStrictIsoDate(input.preferredDate);
  if (!preferredDate) {
    throw new AppError("Invalid preferred date", 400);
  }

  const duplicate = await prisma.hospitalBooking.findFirst({
    where: {
      hospitalId: hospital.id,
      mobileNumber: input.mobileNumber,
      preferredDate,
      timeSlot: input.timeSlot,
      status: "PENDING",
    },
    select: { id: true, bookingCode: true },
  });

  if (duplicate) {
    throw new AppError(
      `You already have a pending booking (${duplicate.bookingCode}) for this date and time slot`,
      409,
    );
  }

  // Link to an existing Patient record internally if mobileNumber matches.
  const matchedPatient = await prisma.patient.findUnique({
    where: { mobileNumber: input.mobileNumber },
    select: { id: true },
  });

  const bookingCode = await generateBookingCode();

  const created = await prisma.hospitalBooking.create({
    data: {
      bookingCode,
      hospitalId: hospital.id,
      doctorId: selectedDoctor?.id ?? null,
      patientId: matchedPatient?.id ?? null,
      patientName: input.patientName,
      mobileNumber: input.mobileNumber,
      preferredDate,
      timeSlot: input.timeSlot,
      reason: input.reason ?? null,
      status: "PENDING",
    },
    select: {
      id: true,
      bookingCode: true,
      preferredDate: true,
      timeSlot: true,
      reason: true,
      status: true,
      createdAt: true,
      doctor: {
        select: {
          id: true,
          name: true,
          username: true,
        },
      },
    },
  });

  return {
    ...created,
    hospital,
  };
}

export async function listHospitalBookings(
  hospitalId: number,
  query: HospitalBookingListQuery,
) {
  const baseWhere: Record<string, unknown> = { hospitalId };

  if (query.doctorId) {
    baseWhere.doctorId = query.doctorId;
  }

  if (query.date) {
    const parsedDate = parseStrictIsoDate(query.date);
    if (parsedDate) {
      baseWhere.preferredDate = parsedDate;
    }
  }

  const search = query.search?.trim();
  if (search) {
    baseWhere.OR = [
      { patientName: { contains: search, mode: "insensitive" } },
      { mobileNumber: { contains: search, mode: "insensitive" } },
      { bookingCode: { contains: search, mode: "insensitive" } },
      { doctor: { name: { contains: search, mode: "insensitive" } } },
    ];
  }

  const where =
    query.status !== "ALL"
      ? { ...baseWhere, status: query.status }
      : baseWhere;

  const skip = (query.page - 1) * query.limit;

  const [bookings, total, statusGroups] = await Promise.all([
    prisma.hospitalBooking.findMany({
      where,
      include: BOOKING_INCLUDE,
      orderBy: [
        { preferredDate: "asc" },
        { createdAt: "desc" },
        { id: "desc" },
      ],
      skip,
      take: query.limit,
    }),
    prisma.hospitalBooking.count({ where }),
    prisma.hospitalBooking.groupBy({
      by: ["status"],
      where: { hospitalId },
      _count: { id: true },
    }),
  ]);

  const counts = {
    all: 0,
    pending: 0,
    confirmed: 0,
    completed: 0,
    cancelled: 0,
  };

  for (const row of statusGroups) {
    const c = row._count.id;
    counts.all += c;
    if (row.status === "PENDING") counts.pending = c;
    if (row.status === "CONFIRMED") counts.confirmed = c;
    if (row.status === "COMPLETED") counts.completed = c;
    if (row.status === "CANCELLED") counts.cancelled = c;
  }

  return {
    bookings,
    counts,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function updateHospitalBookingStatus(
  hospitalId: number,
  bookingId: number,
  input: HospitalBookingUpdateStatusInput,
) {
  const existing = await prisma.hospitalBooking.findFirst({
    where: { id: bookingId, hospitalId },
    select: { id: true },
  });

  if (!existing) {
    throw new AppError("Booking not found", 404);
  }

  return prisma.hospitalBooking.update({
    where: { id: existing.id },
    data: {
      status: input.status,
      ...(input.hospitalNotes !== undefined
        ? { hospitalNotes: input.hospitalNotes }
        : {}),
    },
    include: BOOKING_INCLUDE,
  });
}

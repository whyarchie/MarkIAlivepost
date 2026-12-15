import { beforeEach, describe, expect, mock, test } from "bun:test";

const hospitalFindFirst = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const doctorFindFirst = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const patientFindUnique = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const bookingFindUnique = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const bookingFindFirst = mock(async (_query: unknown): Promise<Record<string, unknown> | null> => null);
const bookingFindMany = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const bookingCount = mock(async (_query: unknown): Promise<number> => 0);
const bookingGroupBy = mock(async (_query: unknown): Promise<Array<Record<string, unknown>>> => []);
const bookingCreate = mock(async (query: any) => ({
  id: 101,
  bookingCode: query.data.bookingCode,
  preferredDate: query.data.preferredDate,
  timeSlot: query.data.timeSlot,
  reason: query.data.reason,
  status: query.data.status,
  createdAt: new Date("2026-12-16T00:00:00Z"),
  doctor: query.data.doctorId
    ? { id: query.data.doctorId, name: "Dr. Sharma", username: "dr.sharma" }
    : null,
}));
const bookingUpdate = mock(async (query: any) => ({
  id: query.where.id,
  status: query.data.status,
  hospitalNotes: query.data.hospitalNotes ?? null,
}));

mock.module("../../config/prisma", () => ({
  default: {
    hospital: { findFirst: hospitalFindFirst },
    doctor: { findFirst: doctorFindFirst },
    patient: { findUnique: patientFindUnique },
    hospitalBooking: {
      findUnique: bookingFindUnique,
      findFirst: bookingFindFirst,
      findMany: bookingFindMany,
      count: bookingCount,
      groupBy: bookingGroupBy,
      create: bookingCreate,
      update: bookingUpdate,
    },
  },
}));

const {
  createPublicHospitalBooking,
  listHospitalBookings,
  updateHospitalBookingStatus,
} = await import("./hospitalBooking.service");
const {
  HospitalBookingUpdateStatusSchema,
  PublicBookingCreateSchema,
} = await import("./hospitalBooking.schema");

function todayIso() {
  const now = new Date();
  return now.toISOString().slice(0, 10);
}

beforeEach(() => {
  hospitalFindFirst.mockClear();
  hospitalFindFirst.mockResolvedValue({
    id: 1,
    name: "Apollo Care",
    userId: "apollo_care",
    helplineNumber: "1800123456",
    address: "12 MG Road",
  });
  doctorFindFirst.mockClear();
  doctorFindFirst.mockResolvedValue(null);
  patientFindUnique.mockClear();
  patientFindUnique.mockResolvedValue(null);
  bookingFindUnique.mockClear();
  bookingFindUnique.mockResolvedValue(null);
  bookingFindFirst.mockClear();
  bookingFindFirst.mockResolvedValue(null);
  bookingFindMany.mockClear();
  bookingFindMany.mockResolvedValue([]);
  bookingCount.mockClear();
  bookingCount.mockResolvedValue(0);
  bookingGroupBy.mockClear();
  bookingGroupBy.mockResolvedValue([]);
  bookingCreate.mockClear();
  bookingUpdate.mockClear();
});

describe("hospital bookings", () => {
  test("PublicBookingCreateSchema validates guest booking fields without OTP", () => {
    const valid = PublicBookingCreateSchema.safeParse({
      patientName: "Arjun Verma",
      mobileNumber: "9876543210",
      preferredDate: todayIso(),
      timeSlot: "MORNING",
      reason: "Routine blood pressure checkup",
    });
    expect(valid.success).toBe(true);

    const badPhone = PublicBookingCreateSchema.safeParse({
      patientName: "Arjun",
      mobileNumber: "123",
      preferredDate: todayIso(),
      timeSlot: "MORNING",
    });
    expect(badPhone.success).toBe(false);

    expect(
      HospitalBookingUpdateStatusSchema.safeParse({
        status: "CONFIRMED",
        hospitalNotes: "Confirmed for 10:30 AM",
      }).success,
    ).toBe(true);
  });

  test("createPublicHospitalBooking creates a booking with optional or pre-selected doctor", async () => {
    const res = await createPublicHospitalBooking("apollo_care", {
      patientName: "Arjun Verma",
      mobileNumber: "9876543210",
      preferredDate: todayIso(),
      timeSlot: "MORNING",
      reason: "Chest checkup",
    });
    expect(res.status).toBe("PENDING");
    expect(res.bookingCode).toMatch(/^BK-/);
    expect(res.hospital.name).toBe("Apollo Care");

    doctorFindFirst.mockResolvedValueOnce({
      id: 9,
      name: "Dr. Sharma",
      username: "dr.sharma",
    });
    const withDoctor = await createPublicHospitalBooking("apollo_care", {
      patientName: "Meera Nair",
      mobileNumber: "9123456789",
      doctorId: 9,
      preferredDate: todayIso(),
      timeSlot: "EVENING",
    });
    expect(withDoctor.doctor?.id).toBe(9);
  });

  test("createPublicHospitalBooking rejects unaffiliated doctor and duplicate pending booking", async () => {
    doctorFindFirst.mockResolvedValueOnce(null);
    await expect(
      createPublicHospitalBooking("apollo_care", {
        patientName: "Meera Nair",
        mobileNumber: "9123456789",
        doctorId: 99,
        preferredDate: todayIso(),
        timeSlot: "AFTERNOON",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    bookingFindFirst.mockResolvedValueOnce({ id: 5, bookingCode: "BK-112233" });
    await expect(
      createPublicHospitalBooking("apollo_care", {
        patientName: "Arjun Verma",
        mobileNumber: "9876543210",
        preferredDate: todayIso(),
        timeSlot: "MORNING",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test("listHospitalBookings and updateHospitalBookingStatus enforce hospital scope", async () => {
    bookingGroupBy.mockResolvedValueOnce([
      { status: "PENDING", _count: { id: 3 } },
      { status: "CONFIRMED", _count: { id: 2 } },
    ]);
    bookingCount.mockResolvedValueOnce(5);
    const list = await listHospitalBookings(1, {
      status: "ALL",
      page: 1,
      limit: 15,
    });
    expect(list.counts).toEqual({
      all: 5,
      pending: 3,
      confirmed: 2,
      completed: 0,
      cancelled: 0,
    });

    bookingFindFirst.mockResolvedValueOnce(null);
    await expect(
      updateHospitalBookingStatus(1, 999, { status: "CONFIRMED" }),
    ).rejects.toMatchObject({ statusCode: 404 });

    bookingFindFirst.mockResolvedValueOnce({ id: 12 });
    const updated = await updateHospitalBookingStatus(1, 12, {
      status: "CONFIRMED",
      hospitalNotes: "Slot confirmed",
    });
    expect(updated.status).toBe("CONFIRMED");
  });
});

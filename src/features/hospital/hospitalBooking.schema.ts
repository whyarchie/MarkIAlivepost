import z from "zod";

export const BOOKING_TIME_SLOTS = ["MORNING", "AFTERNOON", "EVENING"] as const;
export const BOOKING_STATUS_VALUES = [
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
] as const;

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function parseStrictIsoDate(value: string): Date | null {
  if (!DATE_REGEX.test(value)) return null;
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return date;
}

const optionalNullablePositiveId = (label: string) =>
  z.preprocess(
    (val) => (val === "" || val === undefined ? undefined : val),
    z.coerce
      .number({ message: `${label} must be a number` })
      .int(`${label} must be an integer`)
      .positive(`${label} must be positive`)
      .nullable()
      .optional(),
  );

const optionalNullableTrimmedString = (max: number, label: string) =>
  z.preprocess(
    (val) => (val === "" ? null : val),
    z
      .string()
      .trim()
      .max(max, `${label} cannot exceed ${max} characters`)
      .nullable()
      .optional(),
  );

export const PublicBookingCreateSchema = z.object({
  patientName: z
    .string()
    .trim()
    .min(2, "Patient name must be at least 2 characters")
    .max(80, "Patient name cannot exceed 80 characters"),
  mobileNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{10,15}$/, "Mobile number must be 10–15 digits"),
  doctorId: optionalNullablePositiveId("Doctor ID"),
  preferredDate: z
    .string()
    .trim()
    .refine((val) => parseStrictIsoDate(val) !== null, {
      message: "Preferred date must be a valid YYYY-MM-DD date",
    })
    .refine(
      (val) => {
        const parsed = parseStrictIsoDate(val);
        if (!parsed) return false;
        const now = new Date();
        // Allow 1-day UTC tolerance so local-timezone "today" is never rejected.
        const minDate = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1),
        );
        const maxDate = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 90),
        );
        return parsed >= minDate && parsed <= maxDate;
      },
      {
        message: "Preferred date must be between today and 90 days ahead",
      },
    ),
  timeSlot: z.enum(BOOKING_TIME_SLOTS, {
    message: "Time slot must be MORNING, AFTERNOON, or EVENING",
  }),
  reason: optionalNullableTrimmedString(500, "Reason"),
});

export const HospitalBookingListQuerySchema = z.object({
  status: z.enum([...BOOKING_STATUS_VALUES, "ALL"]).optional().default("ALL"),
  doctorId: z.coerce.number().int().positive().optional(),
  date: z
    .string()
    .trim()
    .refine((val) => parseStrictIsoDate(val) !== null, {
      message: "Date filter must be a valid YYYY-MM-DD date",
    })
    .optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

export const HospitalBookingIdParamSchema = z.coerce
  .number({ message: "Booking ID must be a number" })
  .int("Booking ID must be an integer")
  .positive("Booking ID must be positive");

export const HospitalBookingUpdateStatusSchema = z.object({
  status: z.enum(BOOKING_STATUS_VALUES, {
    message: "Status must be PENDING, CONFIRMED, COMPLETED, or CANCELLED",
  }),
  hospitalNotes: optionalNullableTrimmedString(500, "Hospital notes"),
});

export type PublicBookingCreateInput = z.infer<typeof PublicBookingCreateSchema>;
export type HospitalBookingListQuery = z.infer<
  typeof HospitalBookingListQuerySchema
>;
export type HospitalBookingUpdateStatusInput = z.infer<
  typeof HospitalBookingUpdateStatusSchema
>;

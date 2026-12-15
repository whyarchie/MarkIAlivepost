import z from "zod";

export const DOCTOR_EDUCATION_VALUES = [
  "MBBS",
  "MD",
  "MS",
  "DM",
  "MCH",
  "DNB",
  "BDS",
  "MDS",
  "BAMS",
  "BHMS",
  "BUMS",
  "BPT",
  "MPT",
  "PHD",
  "DIPLOMA",
  "FELLOWSHIP",
  "OTHER",
] as const;

export const DoctorEducationEnum = z.enum(DOCTOR_EDUCATION_VALUES, {
  message: "Invalid education qualification",
});

export const DoctorGenderEnum = z.enum(["MALE", "FEMALE", "OTHER"], {
  message: "Invalid gender value",
});

const doctorNameSchema = z
  .string()
  .trim()
  .min(2, "Doctor name must be at least 2 characters")
  .max(60, "Doctor name cannot exceed 60 characters");

const doctorUsernameSchema = z
  .string()
  .trim()
  .min(4, "Username must be at least 4 characters")
  .max(30, "Username too long")
  .regex(
    /^[a-zA-Z0-9_.]+$/,
    "Username can only contain letters, numbers, underscores, and dots",
  );

const doctorPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(50, "Password cannot exceed 50 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one number");

const doctorYoeSchema = z.coerce
  .number({ message: "Years of experience must be a number" })
  .int("Years of experience must be a whole number")
  .min(0, "Years of experience cannot be negative")
  .max(80, "Years of experience cannot exceed 80");

const doctorAboutSchema = z
  .string()
  .trim()
  .min(10, "About section must be at least 10 characters")
  .max(2000, "About section cannot exceed 2000 characters");

const DOCTOR_MEDIA_PATH_REGEX =
  /^\/api\/v1\/doctor\/media\/file\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSafeDoctorProfileImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (DOCTOR_MEDIA_PATH_REGEX.test(trimmed)) return true;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const doctorProfileImageSchema = z.preprocess(
  (val) => (val === "" ? null : val),
  z
    .string()
    .trim()
    .max(1000, "Profile image URL is too long")
    .refine((val) => isSafeDoctorProfileImageUrl(val), {
      message:
        "Profile image must be an uploaded doctor image path or http(s) URL",
    }),
);

const doctorEducationSchema = z
  .array(DoctorEducationEnum, {
    message: "Education must be an array of qualifications",
  })
  .min(1, "Provide at least one education qualification")
  .transform((items) => Array.from(new Set(items)));

const positiveSpecializationIdSchema = z.coerce
  .number({ message: "Specialization ID must be a number" })
  .int("Specialization ID must be an integer")
  .positive("Specialization ID must be positive");

const doctorRegistrationNumberSchema = z
  .string()
  .trim()
  .min(3, "Registration number must be at least 3 characters")
  .max(60, "Registration number cannot exceed 60 characters");

const doctorLanguagesSchema = z
  .array(
    z
      .string()
      .trim()
      .min(2, "Language must be at least 2 characters")
      .max(40, "Language cannot exceed 40 characters"),
  )
  .max(15, "Cannot list more than 15 languages")
  .transform((items) => Array.from(new Set(items)));

const doctorConsultationFeeSchema = z.coerce
  .number({ message: "Consultation fee must be a number" })
  .int("Consultation fee must be a whole number")
  .min(0, "Consultation fee cannot be negative")
  .max(1_000_000, "Consultation fee is too large");

const doctorContactEmailSchema = z
  .string()
  .trim()
  .email("Invalid contact email")
  .max(255, "Contact email cannot exceed 255 characters");

const doctorContactNumberSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{10,15}$/, "Contact number must be 10–15 digits");

const positiveHospitalIdSchema = z.coerce
  .number()
  .int("Hospital ID must be an integer")
  .positive("Hospital ID must be positive");

const doctorProfileCreateFields = {
  yoe: doctorYoeSchema,
  about: doctorAboutSchema.optional(),
  profileImage: doctorProfileImageSchema.nullable().optional(),
  education: doctorEducationSchema,
  specializationId: positiveSpecializationIdSchema,
  gender: DoctorGenderEnum,
  registrationNumber: doctorRegistrationNumberSchema,
  languages: doctorLanguagesSchema.optional(),
  consultationFee: doctorConsultationFeeSchema.optional(),
  contactEmail: doctorContactEmailSchema,
  contactNumber: doctorContactNumberSchema,
};

const doctorProfileUpdateFields = {
  name: doctorNameSchema.optional(),
  yoe: doctorYoeSchema.optional(),
  about: doctorAboutSchema.nullable().optional(),
  profileImage: doctorProfileImageSchema.nullable().optional(),
  education: doctorEducationSchema.optional(),
  specializationId: positiveSpecializationIdSchema.optional(),
  gender: DoctorGenderEnum.optional(),
  registrationNumber: doctorRegistrationNumberSchema.optional(),
  languages: doctorLanguagesSchema.optional(),
  consultationFee: doctorConsultationFeeSchema.nullable().optional(),
  contactEmail: doctorContactEmailSchema.optional(),
  contactNumber: doctorContactNumberSchema.optional(),
};

export const DoctorSchema = z.object({
  name: doctorNameSchema,
  username: doctorUsernameSchema,
  password: doctorPasswordSchema,
  hospitalId: positiveHospitalIdSchema,
  ...doctorProfileCreateFields,
});

export const AdminDoctorCreateSchema = z
  .object({
    name: doctorNameSchema,
    username: doctorUsernameSchema,
    password: doctorPasswordSchema,
    hospitalId: positiveHospitalIdSchema.optional(),
    hospitalIds: z.array(positiveHospitalIdSchema).optional(),
    ...doctorProfileCreateFields,
  })
  .transform(({ hospitalId, hospitalIds, ...rest }) => {
    const merged = [
      ...(hospitalId !== undefined ? [hospitalId] : []),
      ...(hospitalIds ?? []),
    ];
    return {
      ...rest,
      hospitalIds: Array.from(new Set(merged)),
    };
  });

export const DoctorSelfUpdateSchema = z
  .object(doctorProfileUpdateFields)
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });

export const AdminDoctorUpdateSchema = z
  .object({
    doctorId: z.coerce
      .number({ message: "doctorId is required" })
      .int("Doctor ID must be an integer")
      .positive("Doctor ID must be positive"),
    ...doctorProfileUpdateFields,
    username: doctorUsernameSchema.optional(),
    password: doctorPasswordSchema.optional(),
  })
  .refine(
    (data) =>
      Object.entries(data).some(
        ([key, value]) => key !== "doctorId" && value !== undefined,
      ),
    {
      message: "Provide at least one field to update",
    },
  );

export const DoctorLoginSchema = z.object({
  username: doctorUsernameSchema,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(50, "Password cannot exceed 50 characters"),
});

export const DoctorAssignSchema = z
  .object({
    doctorId: z.coerce
      .number()
      .int("Doctor ID must be an integer")
      .positive("Doctor ID must be positive")
      .optional(),
    username: doctorUsernameSchema.optional(),
    password: z.string().min(1, "Password cannot be empty").max(50).optional(),
    hospitalId: positiveHospitalIdSchema.optional(),
  })
  .refine(
    (data) => data.doctorId !== undefined || data.username !== undefined,
    {
      message: "Provide doctorId or username",
    },
  );

export const DoctorUnlinkSchema = z.object({
  doctorId: z.coerce
    .number()
    .int("Doctor ID must be an integer")
    .positive("Doctor ID must be positive"),
  hospitalId: positiveHospitalIdSchema.optional(),
});

export const DoctorUsernameParamSchema = z
  .string()
  .trim()
  .min(1, "Doctor username is required")
  .max(60, "Username too long")
  .regex(
    /^[a-zA-Z0-9_.]+$/,
    "Username can only contain letters, numbers, underscores, and dots",
  );

export const DoctorProfileImageUpdateSchema = z.object({
  profileImage: doctorProfileImageSchema.nullable(),
});

export type DoctorSchemaCreate = z.infer<typeof DoctorSchema>;
export type AdminDoctorCreateInput = z.infer<typeof AdminDoctorCreateSchema>;
export type DoctorCreateInput = AdminDoctorCreateInput;
export type DoctorSelfUpdateInput = z.infer<typeof DoctorSelfUpdateSchema>;
export type AdminDoctorUpdateInput = z.infer<typeof AdminDoctorUpdateSchema>;
export type DoctorLoginInput = z.infer<typeof DoctorLoginSchema>;
export type DoctorAssignInput = z.infer<typeof DoctorAssignSchema>;
export type DoctorUnlinkInput = z.infer<typeof DoctorUnlinkSchema>;

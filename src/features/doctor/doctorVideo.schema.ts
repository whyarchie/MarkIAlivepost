import { z } from "zod";

export const DOCTOR_VIDEO_MAX_BYTES = 50 * 1024 * 1024; // 50 MB for short videos

export const DOCTOR_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

export const DOCTOR_VIDEO_SOURCE_VALUES = ["UPLOAD", "LINK"] as const;

export const DOCTOR_VIDEO_FILE_PATH_REGEX =
  /^\/api\/v1\/doctor\/videos\/file\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function extractUploadedVideoFileId(value: string): string | null {
  const match = value.trim().match(DOCTOR_VIDEO_FILE_PATH_REGEX);
  return match?.[1] ?? null;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      if (url.pathname === "/watch") {
        const id = url.searchParams.get("v");
        return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
      }
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live")) {
        const candidate = parts[1];
        return candidate && /^[a-zA-Z0-9_-]{6,20}$/.test(candidate) ? candidate : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function deriveThumbnailForLink(videoUrl: string): string | null {
  const ytId = extractYouTubeVideoId(videoUrl);
  if (ytId) {
    return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
  }
  return null;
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

const optionalNullableThumbnailSchema = z.preprocess(
  (val) => (val === "" ? null : val),
  z
    .string()
    .trim()
    .max(1000, "Thumbnail URL is too long")
    .refine((val) => isValidHttpUrl(val), {
      message: "Thumbnail URL must be a valid http(s) URL",
    })
    .nullable()
    .optional(),
);

const optionalNullableDurationSchema = z.preprocess(
  (val) => (val === "" || val === undefined ? undefined : val),
  z.coerce
    .number({ message: "Duration must be a number" })
    .int("Duration must be a whole number of seconds")
    .min(1, "Duration must be at least 1 second")
    .max(3600, "Duration cannot exceed 3600 seconds")
    .nullable()
    .optional(),
);

const videoTitleSchema = z
  .string()
  .trim()
  .min(3, "Title must be at least 3 characters")
  .max(150, "Title cannot exceed 150 characters");

const videoUrlRawSchema = z
  .string()
  .trim()
  .min(1, "Video URL is required")
  .max(1000, "Video URL is too long");

export const DoctorVideoCreateSchema = z
  .object({
    doctorId: optionalNullablePositiveId("Doctor ID"),
    hospitalId: optionalNullablePositiveId("Hospital ID"),
    diseaseId: optionalNullablePositiveId("Disease ID"),
    title: videoTitleSchema,
    description: optionalNullableTrimmedString(1000, "Description"),
    topic: optionalNullableTrimmedString(60, "Topic"),
    sourceType: z.enum(DOCTOR_VIDEO_SOURCE_VALUES, {
      message: "sourceType must be UPLOAD or LINK",
    }),
    videoUrl: videoUrlRawSchema,
    thumbnailUrl: optionalNullableThumbnailSchema,
    durationSec: optionalNullableDurationSchema,
    published: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.sourceType === "UPLOAD") {
      if (!extractUploadedVideoFileId(data.videoUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["videoUrl"],
          message:
            "Uploaded video must reference a valid /api/v1/doctor/videos/file/<id> URL",
        });
      }
    } else if (!isValidHttpUrl(data.videoUrl)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["videoUrl"],
        message: "Video link must be a valid http(s) URL",
      });
    }
  });

export const DoctorVideoUpdateSchema = z
  .object({
    hospitalId: optionalNullablePositiveId("Hospital ID"),
    diseaseId: optionalNullablePositiveId("Disease ID"),
    title: videoTitleSchema.optional(),
    description: optionalNullableTrimmedString(1000, "Description"),
    topic: optionalNullableTrimmedString(60, "Topic"),
    sourceType: z
      .enum(DOCTOR_VIDEO_SOURCE_VALUES, {
        message: "sourceType must be UPLOAD or LINK",
      })
      .optional(),
    videoUrl: videoUrlRawSchema.optional(),
    thumbnailUrl: optionalNullableThumbnailSchema,
    durationSec: optionalNullableDurationSchema,
    published: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update",
  });

export const DoctorVideoPresignSchema = z.object({
  doctorId: optionalNullablePositiveId("Doctor ID"),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(DOCTOR_VIDEO_MIME_TYPES, {
    message: "Only MP4, WebM, and MOV videos are supported",
  }),
  byteSize: z
    .number()
    .int()
    .positive()
    .max(DOCTOR_VIDEO_MAX_BYTES, "Video cannot exceed 50 MB"),
});

export const DoctorVideoListQuerySchema = z.object({
  doctorId: z.coerce.number().int().positive().optional(),
  hospitalId: z.coerce.number().int().positive().optional(),
  diseaseId: z.coerce.number().int().positive().optional(),
  sourceType: z.enum(DOCTOR_VIDEO_SOURCE_VALUES).optional(),
  published: z.enum(["true", "false", "all"]).optional(),
  search: z.string().trim().max(120).optional(),
});

export const DoctorVideoIdParamSchema = z.coerce
  .number({ message: "Video ID must be a number" })
  .int("Video ID must be an integer")
  .positive("Video ID must be positive");

export const DoctorVideoFileIdParamSchema = z
  .string()
  .uuid("Invalid video file ID");

export type DoctorVideoCreateInput = z.infer<typeof DoctorVideoCreateSchema>;
export type DoctorVideoUpdateInput = z.infer<typeof DoctorVideoUpdateSchema>;
export type DoctorVideoPresignInput = z.infer<typeof DoctorVideoPresignSchema>;
export type DoctorVideoListQuery = z.infer<typeof DoctorVideoListQuerySchema>;

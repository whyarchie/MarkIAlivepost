import { z } from "zod";
import { isSafeImageUrl } from "./blog.sanitize";

export const BLOG_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const BLOG_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
] as const;

const imageUrlSchema = z
  .string()
  .trim()
  .min(1, "Image URL cannot be empty")
  .max(1000, "Image URL is too long")
  .refine((val) => isSafeImageUrl(val), {
    message: "Image URL must be an uploaded blog image path or http(s) URL",
  });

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

export const BlogCreateSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Title must be at least 3 characters")
    .max(200, "Title cannot exceed 200 characters"),
  summary: z
    .string()
    .trim()
    .min(10, "Summary must be at least 10 characters")
    .max(600, "Summary cannot exceed 600 characters"),
  content: z
    .string()
    .trim()
    .min(1, "Content is required")
    .max(200_000, "Content is too large"),
  images: z
    .array(imageUrlSchema)
    .max(20, "Cannot attach more than 20 gallery images")
    .optional()
    .default([])
    .transform((items) => Array.from(new Set(items))),
  doctorId: optionalNullablePositiveId("Doctor ID"),
  hospitalId: optionalNullablePositiveId("Hospital ID"),
  diseaseId: optionalNullablePositiveId("Disease ID"),
  published: z.boolean().optional().default(true),
});

export const BlogUpdateSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Title must be at least 3 characters")
      .max(200, "Title cannot exceed 200 characters")
      .optional(),
    summary: z
      .string()
      .trim()
      .min(10, "Summary must be at least 10 characters")
      .max(600, "Summary cannot exceed 600 characters")
      .optional(),
    content: z
      .string()
      .trim()
      .min(1, "Content is required")
      .max(200_000, "Content is too large")
      .optional(),
    images: z
      .array(imageUrlSchema)
      .max(20, "Cannot attach more than 20 gallery images")
      .transform((items) => Array.from(new Set(items)))
      .optional(),
    doctorId: optionalNullablePositiveId("Doctor ID"),
    hospitalId: optionalNullablePositiveId("Hospital ID"),
    diseaseId: optionalNullablePositiveId("Disease ID"),
    published: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update",
  });

export const BlogListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().trim().max(120).optional(),
  doctorId: z.coerce.number().int().positive().optional(),
  hospitalId: z.coerce.number().int().positive().optional(),
  diseaseId: z.coerce.number().int().positive().optional(),
  diseaseType: z.enum(["CHRONIC", "ACUTE"]).optional(),
  mine: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  published: z.enum(["true", "false", "all"]).optional(),
});

export const BlogPresignImageSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(BLOG_IMAGE_MIME_TYPES),
  byteSize: z.number().int().positive().max(BLOG_MAX_IMAGE_BYTES),
});

export const BlogImageIdSchema = z.string().uuid("Invalid blog image ID");

export const BlogIdSchema = z.coerce
  .number({ message: "Blog ID must be a number" })
  .int()
  .positive();

export type BlogCreateInput = z.infer<typeof BlogCreateSchema>;
export type BlogUpdateInput = z.infer<typeof BlogUpdateSchema>;
export type BlogListQuery = z.infer<typeof BlogListQuerySchema>;
export type BlogPresignImageInput = z.infer<typeof BlogPresignImageSchema>;

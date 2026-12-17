import { z } from "zod";

export function stripControlChars(value: string): string {
  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const DiscoverSearchRequestSchema = z.object({
  query: z
    .string({ message: "Search query is required" })
    .transform(stripControlChars)
    .pipe(
      z
        .string()
        .min(4, "Please describe your problem or search in at least 4 characters")
        .max(500, "Search query cannot exceed 500 characters"),
    ),
  type: z.enum(["ALL", "HOSPITALS", "DOCTORS"]).default("ALL"),
  city: z
    .preprocess(
      (val) => {
        if (typeof val !== "string") return undefined;
        const cleaned = stripControlChars(val);
        return cleaned.length ? cleaned : undefined;
      },
      z.string().max(100, "City filter cannot exceed 100 characters").optional(),
    ),
  candidateLimit: z
    .number()
    .int()
    .min(1)
    .max(40)
    .optional(),
});

export type DiscoverSearchRequestInput = z.infer<typeof DiscoverSearchRequestSchema>;

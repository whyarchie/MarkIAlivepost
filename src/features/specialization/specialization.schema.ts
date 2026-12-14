import z from "zod";

const specializationNameSchema = z
  .string()
  .trim()
  .min(2, "Specialization name must be at least 2 characters")
  .max(100, "Specialization name cannot exceed 100 characters");

const specializationDescriptionSchema = z
  .string()
  .trim()
  .max(500, "Specialization description cannot exceed 500 characters");

export const SpecializationCreateSchema = z.object({
  name: specializationNameSchema,
  description: specializationDescriptionSchema.optional(),
});

export const SpecializationUpdateSchema = z
  .object({
    id: z.coerce
      .number({ message: "Specialization id is required" })
      .int("Specialization id must be an integer")
      .positive("Specialization id must be positive"),
    name: specializationNameSchema.optional(),
    description: specializationDescriptionSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      Object.entries(data).some(
        ([key, value]) => key !== "id" && value !== undefined,
      ),
    {
      message: "Provide at least one field to update",
    },
  );

export type SpecializationCreateInput = z.infer<
  typeof SpecializationCreateSchema
>;
export type SpecializationUpdateInput = z.infer<
  typeof SpecializationUpdateSchema
>;

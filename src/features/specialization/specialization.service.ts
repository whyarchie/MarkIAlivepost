import prisma from "../../config/prisma";
import { COMMON_ERROR } from "../../constants/messages";
import { AppError } from "../../utils/AppError";
import type {
  SpecializationCreateInput,
  SpecializationUpdateInput,
} from "./specialization.schema";

const SPECIALIZATION_SELECT = {
  id: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function CreateSpecialization(data: SpecializationCreateInput) {
  try {
    return await prisma.specialization.create({
      data: {
        name: data.name,
        ...(data.description !== undefined
          ? { description: data.description }
          : {}),
      },
      select: SPECIALIZATION_SELECT,
    });
  } catch (error: any) {
    if (error?.code === "P2002") {
      throw new AppError("Specialization already exists", 409);
    }
    throw error;
  }
}

export async function GetAllSpecializations() {
  return prisma.specialization.findMany({
    select: SPECIALIZATION_SELECT,
    orderBy: { name: "asc" },
  });
}

export async function SearchSpecializations(value?: string) {
  const query = value?.trim() ?? "";

  return prisma.specialization.findMany({
    where: query
      ? {
          name: {
            contains: query,
            mode: "insensitive",
          },
        }
      : {},
    select: SPECIALIZATION_SELECT,
    orderBy: { name: "asc" },
  });
}

export async function GetSpecializationById(id: number) {
  const specialization = await prisma.specialization.findUnique({
    where: { id },
    select: SPECIALIZATION_SELECT,
  });

  if (!specialization) {
    throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 404);
  }

  return specialization;
}

export async function UpdateSpecialization(data: SpecializationUpdateInput) {
  const { id, ...fields } = data;
  const updates = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

  try {
    return await prisma.specialization.update({
      where: { id },
      data: updates,
      select: SPECIALIZATION_SELECT,
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 404);
    }
    if (error?.code === "P2002") {
      throw new AppError("Specialization already exists", 409);
    }
    throw error;
  }
}

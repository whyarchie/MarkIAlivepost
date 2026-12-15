import { z } from "zod";
import prisma from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import {
  BLOG_IMAGE_MIME_SET,
  matchesBlogImageSignature,
} from "../blog/blog.storage";
import {
  PROFILE_MEDIA_MAX_BYTES,
  PROFILE_MEDIA_MIME_TYPES,
  createProfileMediaIdentity,
  createProfileMediaPresignedUpload,
  deleteProfileMediaStoredObject,
  getProfileMediaDelivery,
  uploadProfileMediaBuffer,
  verifyProfileMediaUploadedObject,
  type ProfileMediaScopeValue,
} from "./profileMedia.storage";

type MediaAuthorRoleValue = "ADMIN" | "HOSPITAL" | "DOCTOR";

const UPLOAD_EXPIRY_MS = 30 * 60 * 1000;

export const ProfileMediaPresignSchema = z.object({
  scope: z.enum(["DOCTOR_AVATAR", "HOSPITAL_LOGO", "HOSPITAL_GALLERY"]),
  ownerId: z.coerce.number().int().positive().optional(),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(PROFILE_MEDIA_MIME_TYPES, {
    message: "Only JPEG, PNG, WebP, GIF, and AVIF images are supported",
  }),
  byteSize: z
    .number()
    .int()
    .positive()
    .max(PROFILE_MEDIA_MAX_BYTES, "Image cannot exceed 10 MB"),
});

export const ProfileMediaFileIdParamSchema = z
  .string()
  .uuid("Invalid media file ID");

function toMediaAuthorRole(user: AuthUserType): MediaAuthorRoleValue {
  if (user.role === "Admin") return "ADMIN";
  if (user.role === "Hospital") return "HOSPITAL";
  if (user.role === "Doctor") return "DOCTOR";
  throw new AppError("You do not have permission to upload media", 403);
}

function normalizeImageMimeType(rawMimeType: string): string {
  const base = rawMimeType.split(";", 1)[0]?.trim().toLowerCase() || "";
  return base === "image/jpg" ? "image/jpeg" : base;
}

export function buildPublicProfileMediaUrl(
  scope: ProfileMediaScopeValue,
  fileId: string,
): string {
  return scope === "DOCTOR_AVATAR"
    ? `/api/v1/doctor/media/file/${fileId}`
    : `/api/v1/hospital/media/file/${fileId}`;
}

async function authorizeMediaTarget(
  user: AuthUserType,
  scope: ProfileMediaScopeValue,
  requestedOwnerId?: number,
): Promise<number | null> {
  if (scope === "DOCTOR_AVATAR") {
    if (user.role === "Doctor") {
      if (requestedOwnerId !== undefined && requestedOwnerId !== user.id) {
        throw new AppError(
          "Doctors can only upload their own profile picture",
          403,
        );
      }
      return user.id;
    }
    if (user.role === "Hospital") {
      if (requestedOwnerId === undefined) return null; // uploading while creating a new doctor
      const doc = await prisma.doctor.findFirst({
        where: {
          id: requestedOwnerId,
          hospitals: { some: { id: user.id } },
        },
        select: { id: true },
      });
      if (!doc) {
        throw new AppError(
          "Doctor not found or not linked to your hospital",
          404,
        );
      }
      return doc.id;
    }
    if (user.role === "Admin") {
      return requestedOwnerId ?? null;
    }
    throw new AppError("You do not have permission to upload doctor photos", 403);
  }

  // HOSPITAL_LOGO or HOSPITAL_GALLERY
  if (user.role === "Hospital") {
    if (requestedOwnerId !== undefined && requestedOwnerId !== user.id) {
      throw new AppError(
        "Hospitals can only upload media for their own profile",
        403,
      );
    }
    return user.id;
  }

  if (user.role === "Admin") {
    if (requestedOwnerId !== undefined) {
      const hospital = await prisma.hospital.findUnique({
        where: { id: requestedOwnerId },
        select: { id: true },
      });
      if (!hospital) {
        throw new AppError("Hospital not found", 404);
      }
      return hospital.id;
    }
    return null;
  }

  throw new AppError(
    "Only hospitals and admins can upload hospital media",
    403,
  );
}

export async function uploadProfileMedia(
  user: AuthUserType,
  input: {
    scope: ProfileMediaScopeValue;
    ownerId?: number;
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
  },
) {
  const role = toMediaAuthorRole(user);
  const ownerId = await authorizeMediaTarget(user, input.scope, input.ownerId);

  const mimeType = normalizeImageMimeType(input.mimeType);
  if (!BLOG_IMAGE_MIME_SET.has(mimeType)) {
    throw new AppError(
      "Only JPEG, PNG, WebP, GIF, and AVIF images are supported",
      400,
    );
  }

  if (input.buffer.length === 0 || input.buffer.length > PROFILE_MEDIA_MAX_BYTES) {
    throw new AppError("Image must be between 1 byte and 10 MB", 400);
  }

  if (!matchesBlogImageSignature(mimeType, input.buffer.subarray(0, 16))) {
    throw new AppError(
      "Image contents do not match the declared file type",
      400,
    );
  }

  const originalName = (input.fileName || "profile-image").slice(0, 255);
  const { id, storageKey } = createProfileMediaIdentity(input.scope, mimeType);

  await uploadProfileMediaBuffer({
    storageKey,
    mimeType,
    buffer: input.buffer,
  });

  try {
    const file = await prisma.profileMediaFile.create({
      data: {
        id,
        scope: input.scope,
        ownerId,
        uploadedByRole: role,
        uploadedById: user.id,
        status: "UPLOADED",
        storageKey,
        originalName,
        mimeType,
        byteSize: input.buffer.length,
        expiresAt: new Date(Date.now() + UPLOAD_EXPIRY_MS),
      },
    });

    return {
      id: file.id,
      scope: file.scope,
      ownerId: file.ownerId,
      url: buildPublicProfileMediaUrl(input.scope, file.id),
      fileName: file.originalName,
      mimeType: file.mimeType,
      byteSize: file.byteSize,
    };
  } catch (err) {
    await deleteProfileMediaStoredObject(storageKey).catch(() => undefined);
    throw err;
  }
}

export async function presignProfileMedia(
  user: AuthUserType,
  input: z.infer<typeof ProfileMediaPresignSchema>,
) {
  const role = toMediaAuthorRole(user);
  const ownerId = await authorizeMediaTarget(user, input.scope, input.ownerId);
  const mimeType = normalizeImageMimeType(input.mimeType);

  const { id, storageKey } = createProfileMediaIdentity(input.scope, mimeType);
  const presigned = await createProfileMediaPresignedUpload({
    storageKey,
    mimeType,
    byteSize: input.byteSize,
  });

  const file = await prisma.profileMediaFile.create({
    data: {
      id,
      scope: input.scope,
      ownerId,
      uploadedByRole: role,
      uploadedById: user.id,
      status: "PENDING",
      storageKey,
      originalName: input.fileName.slice(0, 255),
      mimeType,
      byteSize: input.byteSize,
      expiresAt: new Date(Date.now() + presigned.expiresInSeconds * 1000),
    },
  });

  return {
    id: file.id,
    scope: file.scope,
    ownerId: file.ownerId,
    uploadUrl: presigned.uploadUrl,
    expiresInSeconds: presigned.expiresInSeconds,
    requiredHeaders: presigned.requiredHeaders,
    publicUrl: buildPublicProfileMediaUrl(input.scope, file.id),
  };
}

export async function confirmProfileMedia(user: AuthUserType, fileId: string) {
  toMediaAuthorRole(user);

  const file = await prisma.profileMediaFile.findUnique({
    where: { id: fileId },
  });

  if (!file) {
    throw new AppError("Upload session not found", 404);
  }

  await authorizeMediaTarget(
    user,
    file.scope,
    file.ownerId ?? undefined,
  );

  if (file.status === "UPLOADED") {
    return {
      id: file.id,
      scope: file.scope,
      ownerId: file.ownerId,
      url: buildPublicProfileMediaUrl(file.scope, file.id),
      fileName: file.originalName,
      mimeType: file.mimeType,
      byteSize: file.byteSize,
    };
  }

  if (file.expiresAt.getTime() < Date.now()) {
    throw new AppError("Upload session has expired", 410);
  }

  await verifyProfileMediaUploadedObject({
    storageKey: file.storageKey,
    expectedMimeType: file.mimeType,
    expectedByteSize: file.byteSize,
  });

  const updated = await prisma.profileMediaFile.update({
    where: { id: file.id },
    data: { status: "UPLOADED" },
  });

  return {
    id: updated.id,
    scope: updated.scope,
    ownerId: updated.ownerId,
    url: buildPublicProfileMediaUrl(updated.scope, updated.id),
    fileName: updated.originalName,
    mimeType: updated.mimeType,
    byteSize: updated.byteSize,
  };
}

export async function getProfileMediaForServing(
  fileId: string,
  expectedScopes?: ProfileMediaScopeValue[],
) {
  const file = await prisma.profileMediaFile.findUnique({
    where: { id: fileId },
    select: {
      scope: true,
      status: true,
      storageKey: true,
      originalName: true,
      mimeType: true,
    },
  });

  if (
    !file ||
    file.status !== "UPLOADED" ||
    (expectedScopes && !expectedScopes.includes(file.scope))
  ) {
    throw new AppError("Media file not found", 404);
  }

  return getProfileMediaDelivery({
    storageKey: file.storageKey,
    originalName: file.originalName,
    mimeType: file.mimeType,
  });
}

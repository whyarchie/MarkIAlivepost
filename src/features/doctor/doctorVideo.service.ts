import prisma from "../../config/prisma";
import { COMMON_ERROR } from "../../constants/messages";
import { AppError } from "../../utils/AppError";
import {
  DOCTOR_VIDEO_MAX_BYTES,
  deriveThumbnailForLink,
  extractUploadedVideoFileId,
  isValidHttpUrl,
  type DoctorVideoCreateInput,
  type DoctorVideoListQuery,
  type DoctorVideoPresignInput,
  type DoctorVideoUpdateInput,
} from "./doctorVideo.schema";
import {
  DOCTOR_VIDEO_MIME_SET,
  createDoctorVideoIdentity,
  createDoctorVideoPresignedUpload,
  deleteDoctorVideoStoredObject,
  getDoctorVideoDelivery,
  matchesDoctorVideoSignature,
  uploadDoctorVideoBuffer,
  verifyDoctorVideoUploadedObject,
} from "./doctorVideo.storage";

type VideoAuthorRoleValue = "ADMIN" | "HOSPITAL" | "DOCTOR";

const UPLOAD_URL_EXPIRY_MS = 30 * 60 * 1000;

const DOCTOR_VIDEO_INCLUDE = {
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
  hospital: {
    select: {
      id: true,
      name: true,
      userId: true,
    },
  },
  disease: {
    select: {
      id: true,
      name: true,
      type: true,
    },
  },
} as const;

export function toVideoAuthorRole(user: AuthUserType): VideoAuthorRoleValue {
  if (user.role === "Admin") return "ADMIN";
  if (user.role === "Hospital") return "HOSPITAL";
  if (user.role === "Doctor") return "DOCTOR";
  throw new AppError("You do not have permission to manage doctor videos", 403);
}

function buildPublicVideoUrl(fileId: string): string {
  return `/api/v1/doctor/videos/file/${fileId}`;
}

function normalizeMimeType(rawMimeType: string): string {
  const base = rawMimeType.split(";", 1)[0]?.trim().toLowerCase() || "";
  if (base === "video/x-m4v") return "video/mp4";
  return base;
}

export async function resolveAuthorizedDoctorId(
  user: AuthUserType,
  requestedDoctorId?: number | null,
): Promise<number> {
  if (user.role === "Doctor") {
    if (
      requestedDoctorId !== undefined &&
      requestedDoctorId !== null &&
      requestedDoctorId !== user.id
    ) {
      throw new AppError("Doctors can only manage videos on their own profile", 403);
    }
    const doctor = await prisma.doctor.findUnique({
      where: { id: user.id },
      select: { id: true },
    });
    if (!doctor) throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
    return doctor.id;
  }

  if (user.role === "Hospital") {
    if (!requestedDoctorId) {
      throw new AppError("doctorId is required", 400);
    }
    const doctor = await prisma.doctor.findFirst({
      where: {
        id: requestedDoctorId,
        hospitals: { some: { id: user.id } },
      },
      select: { id: true },
    });
    if (!doctor) {
      throw new AppError(
        "Doctor not found or not linked to your hospital",
        404,
      );
    }
    return doctor.id;
  }

  if (user.role === "Admin") {
    if (!requestedDoctorId) {
      throw new AppError("doctorId is required", 400);
    }
    const doctor = await prisma.doctor.findUnique({
      where: { id: requestedDoctorId },
      select: { id: true },
    });
    if (!doctor) throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
    return doctor.id;
  }

  throw new AppError("You do not have permission to manage doctor videos", 403);
}

async function ensureDiseaseExists(diseaseId: number | null | undefined) {
  if (diseaseId === undefined || diseaseId === null) return;
  const disease = await prisma.disease.findUnique({
    where: { id: diseaseId },
    select: { id: true },
  });
  if (!disease) {
    throw new AppError("Disease not found", 404);
  }
}

async function resolveAuthorizedHospitalId(
  user: AuthUserType,
  requestedHospitalId: number | null | undefined,
  defaultForHospital: boolean,
): Promise<number | null | undefined> {
  if (user.role === "Hospital") {
    if (requestedHospitalId === undefined) {
      return defaultForHospital ? user.id : undefined;
    }
    if (requestedHospitalId === null) {
      return null;
    }
    if (requestedHospitalId !== user.id) {
      throw new AppError(
        "Hospitals can only link videos to their own hospital",
        403,
      );
    }
    return user.id;
  }

  if (requestedHospitalId === undefined) return undefined;
  if (requestedHospitalId === null) return null;

  const hospital = await prisma.hospital.findUnique({
    where: { id: requestedHospitalId },
    select: { id: true },
  });
  if (!hospital) {
    throw new AppError(COMMON_ERROR.INVALID_HOSPITAL, 404);
  }
  return hospital.id;
}

async function validateUploadFileForDoctor(
  videoUrl: string,
  doctorId: number,
  currentVideoId?: number,
) {
  const fileId = extractUploadedVideoFileId(videoUrl);
  if (!fileId) {
    throw new AppError(
      "Uploaded video must reference a valid /api/v1/doctor/videos/file/<id> URL",
      400,
    );
  }

  const file = await prisma.doctorVideoFile.findUnique({
    where: { id: fileId },
    select: {
      id: true,
      doctorId: true,
      doctorVideoId: true,
      status: true,
      storageKey: true,
    },
  });

  if (!file || file.status !== "UPLOADED") {
    throw new AppError("Uploaded video file not found or not finalized", 404);
  }

  if (file.doctorId !== doctorId) {
    throw new AppError("Video file belongs to a different doctor", 403);
  }

  if (file.doctorVideoId !== null && file.doctorVideoId !== currentVideoId) {
    throw new AppError(
      "This uploaded video file is already attached to another video post",
      409,
    );
  }

  return file;
}

export async function uploadDoctorVideoFile(
  user: AuthUserType,
  input: {
    doctorId?: number | null;
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
  },
) {
  const role = toVideoAuthorRole(user);
  const doctorId = await resolveAuthorizedDoctorId(user, input.doctorId);

  const mimeType = normalizeMimeType(input.mimeType);
  if (!DOCTOR_VIDEO_MIME_SET.has(mimeType)) {
    throw new AppError("Only MP4, WebM, and MOV videos are supported", 400);
  }

  if (input.buffer.length === 0 || input.buffer.length > DOCTOR_VIDEO_MAX_BYTES) {
    throw new AppError("Video must be between 1 byte and 50 MB", 400);
  }

  if (!matchesDoctorVideoSignature(mimeType, input.buffer.subarray(0, 16))) {
    throw new AppError(
      "Video contents do not match the declared file type",
      400,
    );
  }

  const originalName = (input.fileName || "short-video").slice(0, 255);
  const { id, storageKey } = createDoctorVideoIdentity(mimeType);

  await uploadDoctorVideoBuffer({
    storageKey,
    mimeType,
    buffer: input.buffer,
  });

  try {
    const file = await prisma.doctorVideoFile.create({
      data: {
        id,
        doctorId,
        uploadedByRole: role,
        uploadedById: user.id,
        status: "UPLOADED",
        storageKey,
        originalName,
        mimeType,
        byteSize: input.buffer.length,
        expiresAt: new Date(Date.now() + UPLOAD_URL_EXPIRY_MS),
      },
    });

    return {
      id: file.id,
      doctorId: file.doctorId,
      url: buildPublicVideoUrl(file.id),
      fileName: file.originalName,
      mimeType: file.mimeType,
      byteSize: file.byteSize,
    };
  } catch (err) {
    await deleteDoctorVideoStoredObject(storageKey).catch(() => undefined);
    throw err;
  }
}

export async function presignDoctorVideoFile(
  user: AuthUserType,
  input: DoctorVideoPresignInput,
) {
  const role = toVideoAuthorRole(user);
  const doctorId = await resolveAuthorizedDoctorId(user, input.doctorId);

  const mimeType = normalizeMimeType(input.mimeType);
  if (!DOCTOR_VIDEO_MIME_SET.has(mimeType)) {
    throw new AppError("Only MP4, WebM, and MOV videos are supported", 400);
  }

  const { id, storageKey } = createDoctorVideoIdentity(mimeType);
  const presigned = await createDoctorVideoPresignedUpload({
    storageKey,
    mimeType,
    byteSize: input.byteSize,
  });

  const file = await prisma.doctorVideoFile.create({
    data: {
      id,
      doctorId,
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
    doctorId: file.doctorId,
    uploadUrl: presigned.uploadUrl,
    expiresInSeconds: presigned.expiresInSeconds,
    requiredHeaders: presigned.requiredHeaders,
    publicUrl: buildPublicVideoUrl(file.id),
  };
}

export async function confirmDoctorVideoFile(
  user: AuthUserType,
  fileId: string,
) {
  toVideoAuthorRole(user);

  const file = await prisma.doctorVideoFile.findUnique({
    where: { id: fileId },
  });

  if (!file) {
    throw new AppError("Video upload session not found", 404);
  }

  await resolveAuthorizedDoctorId(user, file.doctorId);

  if (file.status === "UPLOADED") {
    return {
      id: file.id,
      doctorId: file.doctorId,
      url: buildPublicVideoUrl(file.id),
      fileName: file.originalName,
      mimeType: file.mimeType,
      byteSize: file.byteSize,
    };
  }

  if (file.expiresAt.getTime() < Date.now()) {
    throw new AppError("Video upload session has expired", 410);
  }

  await verifyDoctorVideoUploadedObject({
    storageKey: file.storageKey,
    expectedMimeType: file.mimeType,
    expectedByteSize: file.byteSize,
  });

  const updated = await prisma.doctorVideoFile.update({
    where: { id: file.id },
    data: { status: "UPLOADED" },
  });

  return {
    id: updated.id,
    doctorId: updated.doctorId,
    url: buildPublicVideoUrl(updated.id),
    fileName: updated.originalName,
    mimeType: updated.mimeType,
    byteSize: updated.byteSize,
  };
}

export async function getDoctorVideoFileForServing(fileId: string) {
  const file = await prisma.doctorVideoFile.findUnique({
    where: { id: fileId },
    select: {
      status: true,
      storageKey: true,
      originalName: true,
      mimeType: true,
    },
  });

  if (!file || file.status !== "UPLOADED") {
    throw new AppError("Doctor video not found", 404);
  }

  return getDoctorVideoDelivery({
    storageKey: file.storageKey,
    originalName: file.originalName,
    mimeType: file.mimeType,
  });
}

export async function createDoctorVideo(
  user: AuthUserType,
  input: DoctorVideoCreateInput,
) {
  const role = toVideoAuthorRole(user);
  const doctorId = await resolveAuthorizedDoctorId(user, input.doctorId);
  const hospitalId = await resolveAuthorizedHospitalId(
    user,
    input.hospitalId,
    true,
  );

  await ensureDiseaseExists(input.diseaseId);

  let uploadFileId: string | null = null;
  let videoUrl = input.videoUrl.trim();
  let thumbnailUrl = input.thumbnailUrl ?? null;

  if (input.sourceType === "UPLOAD") {
    const file = await validateUploadFileForDoctor(videoUrl, doctorId);
    uploadFileId = file.id;
    videoUrl = buildPublicVideoUrl(file.id);
  } else if (!thumbnailUrl) {
    thumbnailUrl = deriveThumbnailForLink(videoUrl);
  }

  const created = await prisma.$transaction(async (tx) => {
    const video = await tx.doctorVideo.create({
      data: {
        doctorId,
        hospitalId: hospitalId ?? null,
        diseaseId: input.diseaseId ?? null,
        title: input.title,
        description: input.description ?? null,
        topic: input.topic ?? null,
        sourceType: input.sourceType,
        videoUrl,
        thumbnailUrl,
        durationSec: input.durationSec ?? null,
        published: input.published,
        uploadedByRole: role,
        uploadedById: user.id,
      },
      include: DOCTOR_VIDEO_INCLUDE,
    });

    if (uploadFileId) {
      await tx.doctorVideoFile.update({
        where: { id: uploadFileId },
        data: { doctorVideoId: video.id },
      });
    }

    return video;
  });

  return created;
}

export async function listDoctorVideos(
  user: AuthUserType,
  query: DoctorVideoListQuery,
) {
  toVideoAuthorRole(user);

  const where: Record<string, unknown> = {};

  if (user.role === "Doctor") {
    if (query.doctorId && query.doctorId !== user.id) {
      throw new AppError("Doctors can only view their own videos", 403);
    }
    where.doctorId = user.id;
  } else if (user.role === "Hospital") {
    if (query.doctorId) {
      await resolveAuthorizedDoctorId(user, query.doctorId);
      where.doctorId = query.doctorId;
    } else {
      where.doctor = {
        hospitals: { some: { id: user.id } },
      };
    }
  } else if (query.doctorId) {
    where.doctorId = query.doctorId;
  }

  if (query.hospitalId) {
    where.hospitalId = query.hospitalId;
  }

  if (query.diseaseId) {
    where.diseaseId = query.diseaseId;
  }

  if (query.sourceType) {
    where.sourceType = query.sourceType;
  }

  if (query.published === "true") {
    where.published = true;
  } else if (query.published === "false") {
    where.published = false;
  }

  const search = query.search?.trim();
  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { topic: { contains: search, mode: "insensitive" } },
      { doctor: { name: { contains: search, mode: "insensitive" } } },
      { doctor: { username: { contains: search, mode: "insensitive" } } },
    ];
  }

  return prisma.doctorVideo.findMany({
    where,
    include: DOCTOR_VIDEO_INCLUDE,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function listPublicDoctorVideosByUsername(username: string) {
  const normalized = username.trim();
  if (!normalized) {
    throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 404);
  }

  const doctor = await prisma.doctor.findFirst({
    where: {
      username: {
        equals: normalized,
        mode: "insensitive",
      },
    },
    select: { id: true },
  });

  if (!doctor) {
    throw new AppError("Doctor profile not found", 404);
  }

  return prisma.doctorVideo.findMany({
    where: {
      doctorId: doctor.id,
      published: true,
    },
    select: {
      id: true,
      title: true,
      description: true,
      topic: true,
      sourceType: true,
      videoUrl: true,
      thumbnailUrl: true,
      durationSec: true,
      hospitalId: true,
      hospital: {
        select: {
          id: true,
          name: true,
          userId: true,
        },
      },
      diseaseId: true,
      disease: {
        select: {
          id: true,
          name: true,
          type: true,
        },
      },
      createdAt: true,
      updatedAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function updateDoctorVideo(
  user: AuthUserType,
  videoId: number,
  input: DoctorVideoUpdateInput,
) {
  toVideoAuthorRole(user);

  const existing = await prisma.doctorVideo.findUnique({
    where: { id: videoId },
    include: {
      upload: {
        select: {
          id: true,
          storageKey: true,
        },
      },
    },
  });

  if (!existing) {
    throw new AppError("Doctor video not found", 404);
  }

  await resolveAuthorizedDoctorId(user, existing.doctorId);
  const hospitalId = await resolveAuthorizedHospitalId(
    user,
    input.hospitalId,
    false,
  );

  if (input.diseaseId !== undefined) {
    await ensureDiseaseExists(input.diseaseId);
  }

  const nextSourceType = input.sourceType ?? existing.sourceType;
  const nextVideoUrl = (input.videoUrl ?? existing.videoUrl).trim();

  if (nextSourceType === "UPLOAD") {
    if (!extractUploadedVideoFileId(nextVideoUrl)) {
      throw new AppError(
        "Uploaded video must reference a valid /api/v1/doctor/videos/file/<id> URL",
        400,
      );
    }
  } else if (!isValidHttpUrl(nextVideoUrl)) {
    throw new AppError("Video link must be a valid http(s) URL", 400);
  }

  let nextUploadId: string | null = null;
  let canonicalVideoUrl = nextVideoUrl;

  if (nextSourceType === "UPLOAD") {
    const file = await validateUploadFileForDoctor(
      nextVideoUrl,
      existing.doctorId,
      existing.id,
    );
    nextUploadId = file.id;
    canonicalVideoUrl = buildPublicVideoUrl(file.id);
  }

  let nextThumbnailUrl =
    input.thumbnailUrl !== undefined ? input.thumbnailUrl : existing.thumbnailUrl;
  if (
    nextSourceType === "LINK" &&
    input.thumbnailUrl === undefined &&
    input.videoUrl !== undefined
  ) {
    nextThumbnailUrl = deriveThumbnailForLink(canonicalVideoUrl);
  }

  const oldUploadToDelete =
    existing.upload && existing.upload.id !== nextUploadId ? existing.upload : null;

  const updated = await prisma.$transaction(async (tx) => {
    if (oldUploadToDelete) {
      await tx.doctorVideoFile.delete({
        where: { id: oldUploadToDelete.id },
      });
    }

    const video = await tx.doctorVideo.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.topic !== undefined ? { topic: input.topic } : {}),
        ...(hospitalId !== undefined ? { hospitalId } : {}),
        ...(input.diseaseId !== undefined ? { diseaseId: input.diseaseId } : {}),
        ...(input.durationSec !== undefined
          ? { durationSec: input.durationSec }
          : {}),
        ...(input.published !== undefined ? { published: input.published } : {}),
        sourceType: nextSourceType,
        videoUrl: canonicalVideoUrl,
        thumbnailUrl: nextThumbnailUrl,
      },
      include: DOCTOR_VIDEO_INCLUDE,
    });

    if (nextUploadId && existing.upload?.id !== nextUploadId) {
      await tx.doctorVideoFile.update({
        where: { id: nextUploadId },
        data: { doctorVideoId: existing.id },
      });
    }

    return video;
  });

  if (oldUploadToDelete) {
    await deleteDoctorVideoStoredObject(oldUploadToDelete.storageKey).catch(
      () => undefined,
    );
  }

  return updated;
}

export async function deleteDoctorVideo(user: AuthUserType, videoId: number) {
  toVideoAuthorRole(user);

  const existing = await prisma.doctorVideo.findUnique({
    where: { id: videoId },
    include: {
      upload: {
        select: {
          id: true,
          storageKey: true,
        },
      },
    },
  });

  if (!existing) {
    throw new AppError("Doctor video not found", 404);
  }

  await resolveAuthorizedDoctorId(user, existing.doctorId);

  await prisma.$transaction(async (tx) => {
    if (existing.upload) {
      await tx.doctorVideoFile.delete({
        where: { id: existing.upload.id },
      });
    }
    await tx.doctorVideo.delete({
      where: { id: existing.id },
    });
  });

  if (existing.upload) {
    await deleteDoctorVideoStoredObject(existing.upload.storageKey).catch(
      () => undefined,
    );
  }

  return { id: existing.id };
}

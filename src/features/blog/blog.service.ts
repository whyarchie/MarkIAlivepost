import { randomBytes } from "node:crypto";
import type { Prisma } from "../../../generated/prisma/client";
import prisma from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import {
  estimateReadingTimeMinutes,
  extractBlogImageIds,
  hasVisibleBlogContent,
  sanitizeBlogHtml,
} from "./blog.sanitize";
import {
  BLOG_MAX_IMAGE_BYTES,
  type BlogCreateInput,
  type BlogListQuery,
  type BlogPresignImageInput,
  type BlogUpdateInput,
} from "./blog.schema";
import {
  BLOG_IMAGE_MIME_SET,
  createBlogImageIdentity,
  createBlogPresignedUpload,
  deleteBlogStoredObject,
  getBlogImageDelivery,
  matchesBlogImageSignature,
  uploadBlogImageBuffer,
  verifyBlogUploadedObject,
} from "./blog.storage";

type BlogAuthorRoleValue = "ADMIN" | "HOSPITAL" | "DOCTOR";

const BLOG_INCLUDE = {
  doctor: {
    select: {
      id: true,
      name: true,
      username: true,
      yoe: true,
      about: true,
      profileImage: true,
      education: true,
      gender: true,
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
      logoUrl: true,
      address: true,
      helplineNumber: true,
    },
  },
  disease: {
    select: {
      id: true,
      name: true,
      type: true,
      description: true,
    },
  },
} as const;

const BLOG_LEGACY_SELECT = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  content: true,
  images: true,
  published: true,
  publishedAt: true,
  doctorId: true,
  hospitalId: true,
  doctor: BLOG_INCLUDE.doctor,
  hospital: BLOG_INCLUDE.hospital,
  authorRole: true,
  authorId: true,
  createdAt: true,
  updatedAt: true,
} as const;

type BlogRecordWithRelations = Prisma.BlogPostGetPayload<{
  include: typeof BLOG_INCLUDE;
}>;

type LegacyBlogRecord = Prisma.BlogPostGetPayload<{
  select: typeof BLOG_LEGACY_SELECT;
}>;

function isMissingColumnOrTableError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2022" || code === "P2021";
}

export function requireAdminAuthor(user: AuthUserType): BlogAuthorRoleValue {
  if (user.role !== "Admin") {
    throw new AppError("Only admins can create, publish, or manage blog posts", 403);
  }
  return "ADMIN";
}

function formatBlogPost(
  post:
    | BlogRecordWithRelations
    | (LegacyBlogRecord & { diseaseId: null; disease: null }),
) {
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    content: post.content,
    images: post.images,
    published: post.published,
    publishedAt: post.publishedAt,
    doctorId: post.doctorId,
    hospitalId: post.hospitalId,
    diseaseId: post.diseaseId,
    doctor: post.doctor,
    hospital: post.hospital,
    disease: post.disease,
    authorRole: post.authorRole,
    authorId: post.authorId,
    readingTimeMinutes: estimateReadingTimeMinutes(post.content),
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
}

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return base || "article";
}

async function generateUniqueSlug(title: string): Promise<string> {
  const base = slugifyTitle(title);
  const existing = await prisma.blogPost.findUnique({
    where: { slug: base },
    select: { id: true },
  });
  if (!existing) return base;

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `${base}-${randomBytes(3).toString("hex")}`;
    const conflict = await prisma.blogPost.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!conflict) return candidate;
  }

  return `${base}-${Date.now().toString(36)}`;
}

async function validateOptionalAssociations(
  doctorId: number | null | undefined,
  hospitalId: number | null | undefined,
  diseaseId: number | null | undefined,
) {
  if (hospitalId !== undefined && hospitalId !== null) {
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { id: true },
    });
    if (!hospital) {
      throw new AppError("Hospital not found", 404);
    }
  }

  if (doctorId !== undefined && doctorId !== null) {
    const doctor = await prisma.doctor.findUnique({
      where: { id: doctorId },
      select: { id: true },
    });
    if (!doctor) {
      throw new AppError("Doctor not found", 404);
    }
  }

  if (diseaseId !== undefined && diseaseId !== null) {
    const disease = await prisma.disease.findUnique({
      where: { id: diseaseId },
      select: { id: true },
    });
    if (!disease) {
      throw new AppError("Disease not found", 404);
    }
  }
}

async function syncPostImages(
  tx: Prisma.TransactionClient,
  blogPostId: number,
  sanitizedContent: string,
  images: string[],
) {
  const imageIds = extractBlogImageIds(sanitizedContent, images);

  await tx.blogImage.updateMany({
    where: {
      blogPostId,
      ...(imageIds.length ? { id: { notIn: imageIds } } : {}),
    },
    data: { blogPostId: null },
  });

  if (imageIds.length) {
    await tx.blogImage.updateMany({
      where: {
        id: { in: imageIds },
        status: "UPLOADED",
      },
      data: { blogPostId },
    });
  }
}

export async function uploadBlogImage(
  user: AuthUserType,
  input: {
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
  },
) {
  const role = requireAdminAuthor(user);
  const rawMime = input.mimeType.split(";", 1)[0]?.trim().toLowerCase() || "";
  const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  if (!BLOG_IMAGE_MIME_SET.has(mimeType)) {
    throw new AppError(
      "Unsupported image type. Allowed: JPEG, PNG, WebP, GIF, AVIF",
      400,
    );
  }
  if (!input.buffer.length || input.buffer.length > BLOG_MAX_IMAGE_BYTES) {
    throw new AppError("Image size must be between 1 byte and 10 MB", 400);
  }
  if (!matchesBlogImageSignature(mimeType, input.buffer.subarray(0, 16))) {
    throw new AppError(
      "Image contents do not match the declared file type",
      400,
    );
  }

  const identity = createBlogImageIdentity(mimeType);
  await uploadBlogImageBuffer({
    storageKey: identity.storageKey,
    mimeType,
    buffer: input.buffer,
  });

  const safeName =
    (input.fileName || "image").trim().replace(/[\r\n"/\\]/g, "_").slice(0, 255) ||
    "image";

  const record = await prisma.blogImage.create({
    data: {
      id: identity.id,
      uploadedByRole: role,
      uploadedById: user.id,
      status: "UPLOADED",
      storageKey: identity.storageKey,
      originalName: safeName,
      mimeType,
      byteSize: input.buffer.length,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  return {
    id: record.id,
    url: `/api/v1/blog/images/${record.id}`,
    fileName: record.originalName,
    mimeType: record.mimeType,
    byteSize: record.byteSize,
  };
}

export async function presignBlogImage(
  user: AuthUserType,
  input: BlogPresignImageInput,
) {
  const role = requireAdminAuthor(user);
  const identity = createBlogImageIdentity(input.mimeType);
  const upload = await createBlogPresignedUpload({
    storageKey: identity.storageKey,
    mimeType: input.mimeType,
    byteSize: input.byteSize,
  });

  const expiresAt = new Date(Date.now() + upload.expiresInSeconds * 1000);
  await prisma.blogImage.create({
    data: {
      id: identity.id,
      uploadedByRole: role,
      uploadedById: user.id,
      status: "PENDING",
      storageKey: identity.storageKey,
      originalName: input.fileName,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      expiresAt,
    },
  });

  return {
    imageId: identity.id,
    url: `/api/v1/blog/images/${identity.id}`,
    uploadUrl: upload.uploadUrl,
    expiresAt,
    expiresInSeconds: upload.expiresInSeconds,
    requiredHeaders: upload.requiredHeaders,
  };
}

export async function confirmBlogImage(user: AuthUserType, imageId: string) {
  requireAdminAuthor(user);
  const image = await prisma.blogImage.findUnique({ where: { id: imageId } });
  if (!image) {
    throw new AppError("Blog image not found", 404);
  }

  if (image.status === "UPLOADED") {
    return {
      id: image.id,
      url: `/api/v1/blog/images/${image.id}`,
      fileName: image.originalName,
      mimeType: image.mimeType,
      byteSize: image.byteSize,
    };
  }

  if (image.expiresAt < new Date()) {
    throw new AppError("Upload URL has expired", 400);
  }

  await verifyBlogUploadedObject({
    storageKey: image.storageKey,
    expectedMimeType: image.mimeType,
    expectedByteSize: image.byteSize,
  });

  const updated = await prisma.blogImage.update({
    where: { id: image.id },
    data: { status: "UPLOADED" },
  });

  return {
    id: updated.id,
    url: `/api/v1/blog/images/${updated.id}`,
    fileName: updated.originalName,
    mimeType: updated.mimeType,
    byteSize: updated.byteSize,
  };
}

export async function getBlogImageForServing(imageId: string) {
  const image = await prisma.blogImage.findUnique({
    where: { id: imageId },
  });
  if (!image || image.status !== "UPLOADED") {
    throw new AppError("Blog image not found", 404);
  }
  return getBlogImageDelivery({
    storageKey: image.storageKey,
    originalName: image.originalName,
    mimeType: image.mimeType,
  });
}

export async function createBlogPost(
  user: AuthUserType,
  input: BlogCreateInput,
) {
  const authorRole = requireAdminAuthor(user);
  const sanitizedContent = sanitizeBlogHtml(input.content);
  if (!hasVisibleBlogContent(sanitizedContent)) {
    throw new AppError("Blog content cannot be empty", 400);
  }

  const doctorId = input.doctorId ?? null;
  const hospitalId = input.hospitalId ?? null;
  const diseaseId = input.diseaseId ?? null;
  await validateOptionalAssociations(doctorId, hospitalId, diseaseId);

  const slug = await generateUniqueSlug(input.title);
  const published = input.published ?? true;
  const publishedAt = published ? new Date() : null;

  const created = await prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.create({
      data: {
        slug,
        title: input.title,
        summary: input.summary,
        content: sanitizedContent,
        images: input.images ?? [],
        published,
        publishedAt,
        doctorId,
        hospitalId,
        diseaseId,
        authorRole,
        authorId: user.id,
      },
      include: BLOG_INCLUDE,
    });

    await syncPostImages(tx, post.id, sanitizedContent, post.images);
    return post;
  });

  return formatBlogPost(created);
}

export async function listBlogPosts(
  query: BlogListQuery,
  user?: AuthUserType,
) {
  const buildWhere = (includeDiseaseSearch: boolean): Prisma.BlogPostWhereInput => {
    const w: Prisma.BlogPostWhereInput = {};

    if (user?.role === "Admin" && query.published) {
      if (query.published === "true") w.published = true;
      else if (query.published === "false") w.published = false;
    } else if (user?.role === "Admin" && query.mine) {
      // Admin viewing the blog console sees both published and draft posts.
    } else {
      w.published = true;
    }

    if (query.doctorId) {
      w.doctorId = query.doctorId;
    }
    if (query.hospitalId) {
      w.hospitalId = query.hospitalId;
    }
    if (includeDiseaseSearch) {
      if (query.diseaseId) {
        w.diseaseId = query.diseaseId;
      }
      if (query.diseaseType) {
        w.disease = { type: query.diseaseType };
      }
    }

    if (query.search) {
      const searchFilter: Prisma.BlogPostWhereInput[] = [
        { title: { contains: query.search, mode: "insensitive" } },
        { summary: { contains: query.search, mode: "insensitive" } },
        { doctor: { name: { contains: query.search, mode: "insensitive" } } },
        { hospital: { name: { contains: query.search, mode: "insensitive" } } },
        ...(includeDiseaseSearch
          ? [{ disease: { name: { contains: query.search, mode: "insensitive" as const } } }]
          : []),
      ];
      w.OR = searchFilter;
    }

    return w;
  };

  const where = buildWhere(true);
  const skip = (query.page - 1) * query.limit;

  let total: number;
  let posts: Array<
    BlogRecordWithRelations | (LegacyBlogRecord & { diseaseId: null; disease: null })
  >;

  try {
    [total, posts] = await Promise.all([
      prisma.blogPost.count({ where }),
      prisma.blogPost.findMany({
        where,
        include: BLOG_INCLUDE,
        orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        skip,
        take: query.limit,
      }),
    ]);
  } catch (err) {
    if (!isMissingColumnOrTableError(err)) {
      throw err;
    }
    if (query.diseaseId || query.diseaseType) {
      return {
        blogs: [],
        pagination: {
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 1,
        },
      };
    }
    const legacyWhere = buildWhere(false);
    const [legacyTotal, legacyPosts] = await Promise.all([
      prisma.blogPost.count({ where: legacyWhere }),
      prisma.blogPost.findMany({
        where: legacyWhere,
        select: BLOG_LEGACY_SELECT,
        orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        skip,
        take: query.limit,
      }),
    ]);
    total = legacyTotal;
    posts = legacyPosts.map((post) => ({
      ...post,
      diseaseId: null,
      disease: null,
    }));
  }

  return {
    blogs: posts.map(formatBlogPost),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function listBlogDiseases(
  publishedFilter?: "true" | "false" | "all",
  user?: AuthUserType,
) {
  const where: Prisma.BlogPostWhereInput = {
    diseaseId: { not: null },
  };

  if (user?.role === "Admin" && publishedFilter) {
    if (publishedFilter === "true") where.published = true;
    else if (publishedFilter === "false") where.published = false;
  } else {
    where.published = true;
  }

  const countByDiseaseId = new Map<number, number>();
  try {
    const grouped = await prisma.blogPost.groupBy({
      by: ["diseaseId"],
      where,
      _count: { id: true },
    });
    for (const row of grouped) {
      if (row.diseaseId !== null) {
        countByDiseaseId.set(row.diseaseId, row._count.id);
      }
    }
  } catch (err) {
    if (isMissingColumnOrTableError(err)) {
      return [];
    }
    throw err;
  }

  if (countByDiseaseId.size === 0) {
    return [];
  }

  const diseases = await prisma.disease.findMany({
    where: { id: { in: Array.from(countByDiseaseId.keys()) } },
    select: {
      id: true,
      name: true,
      type: true,
      description: true,
    },
    orderBy: { name: "asc" },
  });

  return diseases
    .map((disease) => ({
      ...disease,
      postCount: countByDiseaseId.get(disease.id) ?? 0,
    }))
    .sort((a, b) => b.postCount - a.postCount || a.name.localeCompare(b.name));
}

export async function getBlogPostByIdOrSlug(
  idOrSlug: string,
  user?: AuthUserType,
) {
  const numericId = /^\d+$/.test(idOrSlug) ? Number(idOrSlug) : null;
  const where = numericId ? { id: numericId } : { slug: idOrSlug };

  let post:
    | BlogRecordWithRelations
    | (LegacyBlogRecord & { diseaseId: null; disease: null })
    | null;

  try {
    post = await prisma.blogPost.findUnique({
      where,
      include: BLOG_INCLUDE,
    });
  } catch (err) {
    if (!isMissingColumnOrTableError(err)) {
      throw err;
    }
    const legacyPost = await prisma.blogPost.findUnique({
      where,
      select: BLOG_LEGACY_SELECT,
    });
    post = legacyPost
      ? { ...legacyPost, diseaseId: null, disease: null }
      : null;
  }

  if (!post) {
    throw new AppError("Blog post not found", 404);
  }

  if (!post.published && user?.role !== "Admin") {
    throw new AppError("Blog post not found", 404);
  }

  return formatBlogPost(post);
}

export async function updateBlogPost(
  id: number,
  user: AuthUserType,
  input: BlogUpdateInput,
) {
  requireAdminAuthor(user);

  const existing = await prisma.blogPost.findUnique({
    where: { id },
  });
  if (!existing) {
    throw new AppError("Blog post not found", 404);
  }

  const nextDoctorId =
    "doctorId" in input ? (input.doctorId ?? null) : existing.doctorId;
  const nextHospitalId =
    "hospitalId" in input ? (input.hospitalId ?? null) : existing.hospitalId;
  const nextDiseaseId =
    "diseaseId" in input ? (input.diseaseId ?? null) : existing.diseaseId;

  await validateOptionalAssociations(
    "doctorId" in input ? nextDoctorId : undefined,
    "hospitalId" in input ? nextHospitalId : undefined,
    "diseaseId" in input ? nextDiseaseId : undefined,
  );

  let nextContent = existing.content;
  if (input.content !== undefined) {
    nextContent = sanitizeBlogHtml(input.content);
    if (!hasVisibleBlogContent(nextContent)) {
      throw new AppError("Blog content cannot be empty", 400);
    }
  }

  const nextImages = input.images !== undefined ? input.images : existing.images;

  let nextPublishedAt = existing.publishedAt;
  if (input.published !== undefined) {
    if (input.published && !existing.publishedAt) {
      nextPublishedAt = new Date();
    } else if (!input.published) {
      nextPublishedAt = null;
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.content !== undefined ? { content: nextContent } : {}),
        ...(input.images !== undefined ? { images: nextImages } : {}),
        ...("doctorId" in input ? { doctorId: nextDoctorId } : {}),
        ...("hospitalId" in input ? { hospitalId: nextHospitalId } : {}),
        ...("diseaseId" in input ? { diseaseId: nextDiseaseId } : {}),
        ...(input.published !== undefined
          ? { published: input.published, publishedAt: nextPublishedAt }
          : {}),
      },
      include: BLOG_INCLUDE,
    });

    await syncPostImages(tx, post.id, nextContent, nextImages);
    return post;
  });

  return formatBlogPost(updated);
}

export async function deleteBlogPost(id: number, user: AuthUserType) {
  requireAdminAuthor(user);

  const existing = await prisma.blogPost.findUnique({
    where: { id },
    include: {
      blogImages: {
        select: { id: true, storageKey: true },
      },
    },
  });

  if (!existing) {
    throw new AppError("Blog post not found", 404);
  }

  await prisma.$transaction(async (tx) => {
    if (existing.blogImages.length) {
      await tx.blogImage.deleteMany({
        where: { id: { in: existing.blogImages.map((img) => img.id) } },
      });
    }
    await tx.blogPost.delete({ where: { id } });
  });

  await Promise.allSettled(
    existing.blogImages.map((img) => deleteBlogStoredObject(img.storageKey)),
  );

  return { id: existing.id, slug: existing.slug };
}

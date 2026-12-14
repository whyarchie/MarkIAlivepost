import express from "express";
import type { Request } from "express";
import { AuthUser, requireRole, verifyAuthToken } from "../../middleware/Auth";
import { AppError } from "../../utils/AppError";
import {
  BLOG_MAX_IMAGE_BYTES,
  BlogCreateSchema,
  BlogIdSchema,
  BlogImageIdSchema,
  BlogListQuerySchema,
  BlogPresignImageSchema,
  BlogUpdateSchema,
} from "./blog.schema";
import {
  confirmBlogImage,
  createBlogPost,
  deleteBlogPost,
  getBlogImageForServing,
  getBlogPostByIdOrSlug,
  listBlogDiseases,
  listBlogPosts,
  presignBlogImage,
  updateBlogPost,
  uploadBlogImage,
} from "./blog.service";

const blogRouter = express.Router();

function extractOptionalUser(req: Request): AuthUserType | undefined {
  const authorization = req.get("authorization");
  const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch?.[1] || req.cookies?.token;
  if (!token) return undefined;
  try {
    return verifyAuthToken(token);
  } catch {
    return undefined;
  }
}

/**
 * @swagger
 * tags:
 *   name: Blog
 *   description: Rich-text blog posts with inline and gallery image uploads and optional doctor/hospital attribution
 */

/**
 * @swagger
 * /api/v1/blog/images/upload:
 *   post:
 *     summary: Upload a blog image directly (Admin Only)
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: header
 *         name: x-file-name
 *         schema: { type: string }
 *         description: Optional original filename
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg:
 *           schema: { type: string, format: binary }
 *         image/png:
 *           schema: { type: string, format: binary }
 *         image/webp:
 *           schema: { type: string, format: binary }
 *         image/gif:
 *           schema: { type: string, format: binary }
 *     responses:
 *       201:
 *         description: Uploaded image metadata and public serving URL
 */
blogRouter.post(
  "/images/upload",
  AuthUser,
  requireRole("Admin"),
  express.raw({
    type: [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/avif",
    ],
    limit: "11mb",
  }),
  async (req, res, next) => {
    try {
      const contentType = req.get("content-type") || "";
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new AppError(
          "Provide a valid image binary payload with Content-Type image/jpeg, image/png, image/webp, or image/gif",
          400,
        );
      }

      const fileNameHeader = req.get("x-file-name");
      const fileName = fileNameHeader
        ? decodeURIComponent(fileNameHeader)
        : undefined;

      const data = await uploadBlogImage(req.user!, {
        buffer: body,
        mimeType: contentType,
        fileName,
      });

      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/blog/images/presign:
 *   post:
 *     summary: Request a presigned upload URL for a blog image (Admin Only)
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fileName, mimeType, byteSize]
 *             properties:
 *               fileName: { type: string }
 *               mimeType: { type: string, enum: [image/jpeg, image/png, image/webp, image/gif] }
 *               byteSize: { type: integer, maximum: 10485760 }
 *     responses:
 *       201:
 *         description: Presigned upload URL and public image URL
 */
blogRouter.post(
  "/images/presign",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const input = BlogPresignImageSchema.parse(req.body);
      const data = await presignBlogImage(req.user!, input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/blog/images/{id}/confirm:
 *   post:
 *     summary: Verify and finalize a presigned blog image upload
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Verified image metadata and public URL
 */
blogRouter.post(
  "/images/:id/confirm",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const imageId = BlogImageIdSchema.parse(req.params.id);
      const data = await confirmBlogImage(req.user!, imageId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/blog/images/{id}:
 *   get:
 *     summary: Serve an uploaded blog image (public)
 *     tags: [Blog]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Image bytes (local storage)
 *       302:
 *         description: Redirect to signed cloud storage image URL
 *       404:
 *         description: Image not found
 */
blogRouter.get("/images/:id", async (req, res, next) => {
  try {
    const imageId = BlogImageIdSchema.parse(req.params.id);
    const delivery = await getBlogImageForServing(imageId);
    if (delivery.type === "redirect") {
      res.setHeader("Cache-Control", "private, max-age=60");
      res.redirect(302, delivery.url);
      return;
    }
    res.setHeader("Content-Type", delivery.mimeType);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.status(200).send(delivery.buffer);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/blog/diseases:
 *   get:
 *     summary: List diseases linked to blog posts with post counts
 *     tags: [Blog]
 *     parameters:
 *       - { in: query, name: published, schema: { type: string, enum: ["true", "false", "all"] } }
 *     responses:
 *       200:
 *         description: List of diseases linked to blog posts
 */
blogRouter.get("/diseases", async (req, res, next) => {
  try {
    const published =
      req.query.published === "true" ||
      req.query.published === "false" ||
      req.query.published === "all"
        ? req.query.published
        : undefined;
    const user = extractOptionalUser(req);
    const data = await listBlogDiseases(published, user);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/blog:
 *   get:
 *     summary: List blog posts (public published posts, or all/draft posts for Admin)
 *     tags: [Blog]
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 12 } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: doctorId, schema: { type: integer } }
 *       - { in: query, name: hospitalId, schema: { type: integer } }
 *       - { in: query, name: diseaseId, schema: { type: integer } }
 *       - { in: query, name: diseaseType, schema: { type: string, enum: ["CHRONIC", "ACUTE"] } }
 *       - { in: query, name: mine, schema: { type: string, enum: ["true", "false"] } }
 *       - { in: query, name: published, schema: { type: string, enum: ["true", "false", "all"] } }
 *     responses:
 *       200:
 *         description: Paginated list of blog posts
 */
blogRouter.get("/", async (req, res, next) => {
  try {
    const query = BlogListQuerySchema.parse(req.query);
    const user = extractOptionalUser(req);
    const data = await listBlogPosts(query, user);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/blog:
 *   post:
 *     summary: Create a new blog post (Admin Only)
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, summary, content]
 *             properties:
 *               title: { type: string }
 *               summary: { type: string }
 *               content: { type: string, description: "Rich text HTML with inline uploaded images" }
 *               images: { type: array, items: { type: string } }
 *               doctorId: { type: integer, nullable: true }
 *               hospitalId: { type: integer, nullable: true }
 *               diseaseId: { type: integer, nullable: true }
 *               published: { type: boolean, default: true }
 *     responses:
 *       201:
 *         description: Blog post created
 */
blogRouter.post(
  "/",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const input = BlogCreateSchema.parse(req.body);
      const data = await createBlogPost(req.user!, input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/blog/{idOrSlug}:
 *   get:
 *     summary: Get a single blog post by numeric ID or slug
 *     tags: [Blog]
 *     parameters:
 *       - in: path
 *         name: idOrSlug
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Blog post details
 *       404:
 *         description: Blog post not found
 */
blogRouter.get("/:idOrSlug", async (req, res, next) => {
  try {
    const idOrSlug = String(req.params.idOrSlug || "").trim();
    if (!idOrSlug) {
      throw new AppError("Blog post identifier is required", 400);
    }
    const user = extractOptionalUser(req);
    const data = await getBlogPostByIdOrSlug(idOrSlug, user);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/blog/{id}:
 *   patch:
 *     summary: Update an existing blog post (Admin Only)
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Blog post updated
 */
blogRouter.patch(
  "/:id",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const id = BlogIdSchema.parse(req.params.id);
      const input = BlogUpdateSchema.parse(req.body);
      const data = await updateBlogPost(id, req.user!, input);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/blog/{id}:
 *   delete:
 *     summary: Delete a blog post (Admin Only)
 *     tags: [Blog]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Blog post deleted
 */
blogRouter.delete(
  "/:id",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const id = BlogIdSchema.parse(req.params.id);
      const data = await deleteBlogPost(id, req.user!);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

export default blogRouter;

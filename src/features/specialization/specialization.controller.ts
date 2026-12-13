import express from "express";
import { AuthUser, requireRole } from "../../middleware/Auth";
import { COMMON_ERROR } from "../../constants/messages";
import { AppError } from "../../utils/AppError";
import {
  SpecializationCreateSchema,
  SpecializationUpdateSchema,
} from "./specialization.schema";
import {
  CreateSpecialization,
  GetAllSpecializations,
  GetSpecializationById,
  SearchSpecializations,
  UpdateSpecialization,
} from "./specialization.service";

const specializationRouter = express.Router();

/**
 * @swagger
 * tags:
 *   name: Specializations
 *   description: API to manage doctor specializations
 */

/**
 * @swagger
 * /api/v1/specialization/create:
 *   post:
 *     summary: Create a new specialization (Hospital or Admin)
 *     tags: [Specializations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *             example:
 *               name: "Cardiology"
 *               description: "Diagnosis and treatment of heart and blood vessel disorders"
 *     responses:
 *       201:
 *         description: Specialization created successfully
 *       400:
 *         description: Validation error
 *       403:
 *         description: Caller is not a hospital or admin
 *       409:
 *         description: Specialization already exists
 */
specializationRouter.post(
  "/create",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const safeData = SpecializationCreateSchema.parse(req.body);
      const specialization = await CreateSpecialization(safeData);
      res.status(201).json({
        success: true,
        data: specialization,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/specialization/update:
 *   patch:
 *     summary: Update a specialization (Admin Only)
 *     tags: [Specializations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id]
 *             properties:
 *               id:
 *                 type: integer
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *                 nullable: true
 *             example:
 *               id: 1
 *               description: "Updated specialization description"
 *     responses:
 *       200:
 *         description: Specialization updated successfully
 *       400:
 *         description: Validation error
 *       403:
 *         description: Caller is not an admin
 *       404:
 *         description: Specialization not found
 *       409:
 *         description: Specialization name already exists
 */
specializationRouter.patch(
  "/update",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const safeData = SpecializationUpdateSchema.parse(req.body);
      const specialization = await UpdateSpecialization(safeData);
      res.status(200).json({
        success: true,
        data: specialization,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/specialization/all:
 *   get:
 *     summary: Get all specializations
 *     tags: [Specializations]
 *     responses:
 *       200:
 *         description: List of all specializations
 */
specializationRouter.get("/all", async (_req, res, next) => {
  try {
    const specializations = await GetAllSpecializations();
    res.status(200).json({
      success: true,
      data: specializations,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/specialization/search:
 *   get:
 *     summary: Search specializations by name
 *     tags: [Specializations]
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         description: Search text matched against specialization name
 *         example: "Cardio"
 *     responses:
 *       200:
 *         description: Matching specializations
 */
specializationRouter.get("/search", async (req, res, next) => {
  try {
    const query =
      typeof req.query.name === "string"
        ? req.query.name
        : typeof req.query.value === "string"
          ? req.query.value
          : "";
    const specializations = await SearchSpecializations(query);
    res.status(200).json({
      success: true,
      data: specializations,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/specialization/:
 *   get:
 *     summary: Get specialization by ID
 *     tags: [Specializations]
 *     parameters:
 *       - in: query
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Specialization ID
 *         example: "1"
 *     responses:
 *       200:
 *         description: Specialization details
 *       400:
 *         description: Invalid specialization ID
 *       404:
 *         description: Specialization not found
 */
specializationRouter.get("/", async (req, res, next) => {
  try {
    const id = Number(req.query.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError(COMMON_ERROR.INVALID_SPECIALIZATION, 400);
    }
    const specialization = await GetSpecializationById(id);
    res.status(200).json({
      success: true,
      data: specialization,
    });
  } catch (error) {
    next(error);
  }
});

export default specializationRouter;

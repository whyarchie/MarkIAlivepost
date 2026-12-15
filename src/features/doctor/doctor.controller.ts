import express from "express";
import { AuthUser, requireRole } from "../../middleware/Auth";
import { AppError } from "../../utils/AppError";
import HashPassword from "../../utils/hashUtils";
import { COMMON_ERROR } from "../../constants/messages";
import {
  AdminDoctorCreateSchema,
  AdminDoctorUpdateSchema,
  DoctorAssignSchema,
  DoctorLoginSchema,
  DoctorProfileImageUpdateSchema,
  DoctorSchema,
  DoctorSelfUpdateSchema,
  DoctorUnlinkSchema,
  DoctorUsernameParamSchema,
} from "./doctor.schema";
import {
  DoctorVideoCreateSchema,
  DoctorVideoFileIdParamSchema,
  DoctorVideoIdParamSchema,
  DoctorVideoListQuerySchema,
  DoctorVideoPresignSchema,
  DoctorVideoUpdateSchema,
} from "./doctorVideo.schema";
import {
  AssignDoctorToHospital,
  CreateDoctor,
  DoctorLogin,
  GetAllDoctorsForAdmin,
  GetDoctorByHostpialId,
  getDoctorInformation,
  GetDoctorProfile,
  GetPublicDoctorProfileByUsername,
  RemoveDoctorFromHospital,
  SearchDoctorForHospital,
  SearchDoctorsForAdmin,
  UpdateDoctorProfile,
  UpdateDoctorProfileImage,
} from "./doctor.service";
import {
  ProfileMediaFileIdParamSchema,
  ProfileMediaPresignSchema,
  confirmProfileMedia,
  getProfileMediaForServing,
  presignProfileMedia,
  uploadProfileMedia,
} from "../hospital/profileMedia.service";
import {
  confirmDoctorVideoFile,
  createDoctorVideo,
  deleteDoctorVideo,
  getDoctorVideoFileForServing,
  listDoctorVideos,
  listPublicDoctorVideosByUsername,
  presignDoctorVideoFile,
  updateDoctorVideo,
  uploadDoctorVideoFile,
} from "./doctorVideo.service";

const doctorRouter = express.Router();

/**
 * @swagger
 * tags:
 *   name: Doctors
 *   description: API to manage doctors, authentication, and hospital affiliations
 */

/**
 * @swagger
 * /api/v1/doctor/create:
 *   post:
 *     summary: Create a new doctor account (Hospital or Admin)
 *     description: >
 *       Creates a new doctor account with `username` and `password`.
 *       - **Hospital**: Links the new doctor to the authenticated hospital.
 *       - **Admin**: Optionally links the doctor to `hospitalId` or `hospitalIds`.
 *       Fails with 409 if the username already exists.
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, username, password, yoe, education, specializationId, gender, registrationNumber, contactEmail, contactNumber]
 *             properties:
 *               name:
 *                 type: string
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *               yoe:
 *                 type: integer
 *                 description: Years of experience (0-80)
 *               about:
 *                 type: string
 *               education:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [MBBS, MD, MS, DM, MCH, DNB, BDS, MDS, BAMS, BHMS, BUMS, BPT, MPT, PHD, DIPLOMA, FELLOWSHIP, OTHER]
 *               specializationId:
 *                 type: integer
 *                 description: Foreign key referencing Specialization.id
 *               gender:
 *                 type: string
 *                 enum: [MALE, FEMALE, OTHER]
 *               registrationNumber:
 *                 type: string
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *               consultationFee:
 *                 type: integer
 *                 description: Consultation fee in rupees
 *               contactEmail:
 *                 type: string
 *               contactNumber:
 *                 type: string
 *               hospitalId:
 *                 type: integer
 *                 description: Optional for Admin when linking a single hospital
 *               hospitalIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *                 description: Optional for Admin when linking multiple hospitals
 *             example:
 *               name: "Dr. Shivam Singh"
 *               username: "dr.shivam"
 *               password: "Password123"
 *               yoe: 8
 *               about: "Consultant physician focusing on chronic metabolic and cardiovascular care."
 *               education: ["MBBS", "MD"]
 *               specializationId: 1
 *               gender: "MALE"
 *               registrationNumber: "DMC-2018-49201"
 *               languages: ["English", "Hindi"]
 *               consultationFee: 900
 *               contactEmail: "shivam.singh@alivepost.health"
 *               contactNumber: "9811011099"
 *     responses:
 *       201:
 *         description: Doctor created successfully
 *       403:
 *         description: Caller is not a hospital or admin
 *       404:
 *         description: Invalid hospital ID or specialization ID
 *       409:
 *         description: Doctor username, registration number, contact email, or contact number already exists
 */
doctorRouter.post(
  "/create",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      if (user.role === "Admin") {
        const safeData = AdminDoctorCreateSchema.parse(req.body);
        safeData.password = await HashPassword(safeData.password);
        const result = await CreateDoctor(safeData);
        res.status(201).json({
          success: true,
          data: result,
        });
        return;
      }

      const safeData = DoctorSchema.parse({ ...req.body, hospitalId: user.id });
      safeData.password = await HashPassword(safeData.password);
      const result = await CreateDoctor(safeData);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/login:
 *   post:
 *     summary: Login a doctor
 *     tags: [Doctors]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username, password]
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *             example:
 *               username: "dr.sharma"
 *               password: "Doctor@123"
 *     responses:
 *       200:
 *         description: Login successful, returns token cookie and accessToken
 *       401:
 *         description: Invalid username or password
 */
doctorRouter.post("/login", async (req, res, next) => {
  try {
    const safeData = DoctorLoginSchema.parse(req.body);
    const doctor = await DoctorLogin(safeData);
    res
      .status(200)
      .cookie("token", doctor.token, {
        httpOnly: true,
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      })
      .json({
        success: true,
        data: doctor.safeData,
        accessToken: doctor.token,
      });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/doctor/me:
 *   get:
 *     summary: Get the authenticated doctor's own profile (Doctor Only)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Doctor profile with linked hospitals
 *       403:
 *         description: Caller is not a doctor
 *       404:
 *         description: Doctor not found
 */
doctorRouter.get(
  "/me",
  AuthUser,
  requireRole("Doctor"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const doctor = await GetDoctorProfile(user.id);
      res.status(200).json({
        success: true,
        data: doctor,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/me:
 *   patch:
 *     summary: Update the authenticated doctor's own profile (Doctor Only)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               yoe:
 *                 type: integer
 *               about:
 *                 type: string
 *                 nullable: true
 *               education:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [MBBS, MD, MS, DM, MCH, DNB, BDS, MDS, BAMS, BHMS, BUMS, BPT, MPT, PHD, DIPLOMA, FELLOWSHIP, OTHER]
 *               specializationId:
 *                 type: integer
 *                 description: Foreign key referencing Specialization.id
 *               gender:
 *                 type: string
 *                 enum: [MALE, FEMALE, OTHER]
 *               registrationNumber:
 *                 type: string
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *               consultationFee:
 *                 type: integer
 *                 nullable: true
 *               contactEmail:
 *                 type: string
 *               contactNumber:
 *                 type: string
 *             example:
 *               yoe: 10
 *               about: "Senior consultant in respiratory and sleep medicine."
 *               education: ["MBBS", "MD", "FELLOWSHIP"]
 *               consultationFee: 1100
 *     responses:
 *       200:
 *         description: Updated doctor profile
 *       400:
 *         description: Validation error
 *       403:
 *         description: Caller is not a doctor
 *       404:
 *         description: Doctor or specialization not found
 *       409:
 *         description: Registration number, contact email, or contact number already in use
 */
doctorRouter.patch(
  "/me",
  AuthUser,
  requireRole("Doctor"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const safeData = DoctorSelfUpdateSchema.parse(req.body);
      const doctor = await UpdateDoctorProfile(user.id, safeData);
      res.status(200).json({
        success: true,
        data: doctor,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/update:
 *   patch:
 *     summary: Update any doctor's profile or credentials (Admin Only)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [doctorId]
 *             properties:
 *               doctorId:
 *                 type: integer
 *               name:
 *                 type: string
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *               yoe:
 *                 type: integer
 *               about:
 *                 type: string
 *                 nullable: true
 *               education:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [MBBS, MD, MS, DM, MCH, DNB, BDS, MDS, BAMS, BHMS, BUMS, BPT, MPT, PHD, DIPLOMA, FELLOWSHIP, OTHER]
 *               specializationId:
 *                 type: integer
 *                 description: Foreign key referencing Specialization.id
 *               gender:
 *                 type: string
 *                 enum: [MALE, FEMALE, OTHER]
 *               registrationNumber:
 *                 type: string
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *               consultationFee:
 *                 type: integer
 *                 nullable: true
 *               contactEmail:
 *                 type: string
 *               contactNumber:
 *                 type: string
 *             example:
 *               doctorId: 1
 *               yoe: 15
 *               specializationId: 2
 *               consultationFee: 1400
 *     responses:
 *       200:
 *         description: Updated doctor profile
 *       400:
 *         description: Validation error
 *       403:
 *         description: Caller is not an admin
 *       404:
 *         description: Doctor or specialization not found
 *       409:
 *         description: Username, registration number, contact email, or contact number already in use
 */
doctorRouter.patch(
  "/update",
  AuthUser,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const { doctorId, ...fields } = AdminDoctorUpdateSchema.parse(req.body);
      if (fields.password) {
        fields.password = await HashPassword(fields.password);
      }
      const doctor = await UpdateDoctorProfile(doctorId, fields);
      res.status(200).json({
        success: true,
        data: doctor,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/assign:
 *   post:
 *     summary: Link an existing doctor to a hospital (Hospital requires doctor's password; Admin does not)
 *     description: >
 *       - **Hospital**: Must provide `username` (or `doctorId`) AND the doctor's
 *         `password` to link that doctor to the authenticated hospital.
 *       - **Admin**: Must provide `hospitalId` alongside `doctorId` or `username`.
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               doctorId:
 *                 type: integer
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *                 description: Required when called by a Hospital
 *               hospitalId:
 *                 type: integer
 *                 description: Required when called by an Admin
 *             example:
 *               username: "dr.shivam"
 *               password: "Password123"
 *     responses:
 *       200:
 *         description: Doctor linked to hospital successfully
 *       400:
 *         description: Validation error or missing password / hospitalId
 *       401:
 *         description: Invalid username or password
 *       403:
 *         description: Unauthorized role
 *       404:
 *         description: Doctor or hospital not found
 *       409:
 *         description: Doctor is already associated with this hospital
 */
doctorRouter.post(
  "/assign",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const safeData = DoctorAssignSchema.parse(req.body);
      const isAdmin = user.role === "Admin";
      const targetHospitalId = isAdmin ? safeData.hospitalId : user.id;

      if (!targetHospitalId) {
        throw new AppError("hospitalId is required for Admin", 400);
      }

      const result = await AssignDoctorToHospital(targetHospitalId, safeData, {
        requirePassword: !isAdmin,
      });
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/remove:
 *   delete:
 *     summary: Unlink a doctor from a hospital (Hospital or Admin)
 *     description: >
 *       Hospital callers unlink the doctor from their own hospital. Admin callers
 *       must provide `hospitalId` in the request body or query parameters.
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [doctorId]
 *             properties:
 *               doctorId:
 *                 type: integer
 *               hospitalId:
 *                 type: integer
 *                 description: Required when called by Admin
 *             example:
 *               doctorId: 1
 *               hospitalId: 2
 *     responses:
 *       200:
 *         description: Doctor unlinked from hospital successfully
 *       400:
 *         description: Validation error or missing hospitalId for Admin
 *       403:
 *         description: Caller is not a hospital or admin
 *       404:
 *         description: Doctor not found in this hospital
 */
doctorRouter.delete(
  "/remove",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const rawDoctorId = req.body?.doctorId ?? req.query.doctorId;
      const rawHospitalId = req.body?.hospitalId ?? req.query.hospitalId;
      const safeData = DoctorUnlinkSchema.parse({
        doctorId: rawDoctorId,
        ...(rawHospitalId !== undefined ? { hospitalId: rawHospitalId } : {}),
      });

      const targetHospitalId =
        user.role === "Admin" ? safeData.hospitalId : user.id;

      if (!targetHospitalId) {
        throw new AppError("hospitalId is required for Admin", 400);
      }

      const result = await RemoveDoctorFromHospital(targetHospitalId, safeData);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/all:
 *   get:
 *     summary: Get doctors (Hospital sees only its linked doctors; Admin sees all doctors)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: List of doctors
 *       403:
 *         description: Caller is not a hospital or admin
 */
doctorRouter.get(
  "/all",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const result =
        user.role === "Admin"
          ? await GetAllDoctorsForAdmin()
          : await GetDoctorByHostpialId(user.id);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/search:
 *   get:
 *     summary: Search doctors by name or username (Hospital sees only its linked doctors; Admin searches all)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         description: Search text matched against doctor name or username
 *     responses:
 *       200:
 *         description: Matching doctors
 *       403:
 *         description: Caller is not a hospital or admin
 */
doctorRouter.get(
  "/search",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const name = typeof req.query.name === "string" ? req.query.name : "";
      const user = req.user!;

      const result =
        user.role === "Admin"
          ? await SearchDoctorsForAdmin(name)
          : await SearchDoctorForHospital({ name, id: user.id });

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/:
 *   get:
 *     summary: Get doctor details (Hospital sees only linked doctors and its own patients; Admin sees full details)
 *     tags: [Doctors]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Doctor ID
 *     responses:
 *       200:
 *         description: Doctor details
 *       400:
 *         description: Invalid doctor ID
 *       403:
 *         description: Caller is not a hospital or admin
 *       404:
 *         description: Doctor or specialization not found
 */
doctorRouter.get(
  "/",
  AuthUser,
  requireRole("Hospital", "Admin"),
  async (req, res, next) => {
    try {
      const user = req.user!;
      const id = Number(req.query.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 400);
      }
      const result = await getDoctorInformation({
        id,
        ...(user.role === "Hospital" ? { hospitalId: user.id } : {}),
      });
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/media/upload:
 *   post:
 *     summary: Upload a doctor profile picture to object storage (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Uploaded doctor profile picture URL
 */
doctorRouter.post(
  "/media/upload",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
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
          "Provide a valid image binary payload with Content-Type image/jpeg, image/png, image/webp, GIF, or AVIF",
          400,
        );
      }

      const rawDoctorId = req.query.doctorId ?? req.get("x-doctor-id");
      const ownerId =
        rawDoctorId !== undefined && rawDoctorId !== ""
          ? Number(rawDoctorId)
          : undefined;
      if (
        ownerId !== undefined &&
        (!Number.isInteger(ownerId) || ownerId <= 0)
      ) {
        throw new AppError("doctorId must be a positive integer", 400);
      }

      const fileNameHeader = req.get("x-file-name");
      const fileName = fileNameHeader
        ? decodeURIComponent(fileNameHeader)
        : undefined;

      const data = await uploadProfileMedia(req.user!, {
        scope: "DOCTOR_AVATAR",
        ownerId,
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

doctorRouter.post(
  "/media/presign",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const input = ProfileMediaPresignSchema.parse({
        ...req.body,
        scope: "DOCTOR_AVATAR",
      });
      const data = await presignProfileMedia(req.user!, input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.post(
  "/media/file/:id/confirm",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const fileId = ProfileMediaFileIdParamSchema.parse(req.params.id);
      const data = await confirmProfileMedia(req.user!, fileId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.get("/media/file/:id", async (req, res, next) => {
  try {
    const fileId = ProfileMediaFileIdParamSchema.parse(req.params.id);
    const delivery = await getProfileMediaForServing(fileId, [
      "DOCTOR_AVATAR",
    ]);
    res.setHeader("Cache-Control", "private, max-age=60");
    res.redirect(302, delivery.url);
  } catch (error) {
    next(error);
  }
});

doctorRouter.patch(
  "/:doctorId/profile-image",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const doctorId = Number(req.params.doctorId);
      if (!Number.isInteger(doctorId) || doctorId <= 0) {
        throw new AppError(COMMON_ERROR.INVALID_DOCTOR, 400);
      }
      const { profileImage } = DoctorProfileImageUpdateSchema.parse(req.body);
      const data = await UpdateDoctorProfileImage(
        req.user!,
        doctorId,
        profileImage,
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

async function handlePublicDoctorProfile(
  rawUsername: unknown,
  res: express.Response,
  next: express.NextFunction,
) {
  try {
    const username = DoctorUsernameParamSchema.parse(rawUsername);
    const data = await GetPublicDoctorProfileByUsername(username);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * @swagger
 * /api/v1/doctor/videos/upload:
 *   post:
 *     summary: Upload a short health-tip video directly for a doctor profile (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: doctorId
 *         schema: { type: integer }
 *         description: Required for Admin or Hospital; optional for Doctor
 *       - in: header
 *         name: x-file-name
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         video/mp4:
 *           schema: { type: string, format: binary }
 *         video/webm:
 *           schema: { type: string, format: binary }
 *         video/quicktime:
 *           schema: { type: string, format: binary }
 *     responses:
 *       201:
 *         description: Uploaded video metadata and public playback URL
 */
doctorRouter.post(
  "/videos/upload",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  express.raw({
    type: ["video/mp4", "video/webm", "video/quicktime"],
    limit: "52mb",
  }),
  async (req, res, next) => {
    try {
      const contentType = req.get("content-type") || "";
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new AppError(
          "Provide a valid video payload with Content-Type video/mp4, video/webm, or video/quicktime",
          400,
        );
      }

      const rawDoctorId = req.query.doctorId ?? req.get("x-doctor-id");
      const doctorId =
        rawDoctorId !== undefined && rawDoctorId !== ""
          ? Number(rawDoctorId)
          : undefined;
      if (
        doctorId !== undefined &&
        (!Number.isInteger(doctorId) || doctorId <= 0)
      ) {
        throw new AppError("doctorId must be a positive integer", 400);
      }

      const fileNameHeader = req.get("x-file-name");
      const fileName = fileNameHeader
        ? decodeURIComponent(fileNameHeader)
        : undefined;

      const data = await uploadDoctorVideoFile(req.user!, {
        doctorId,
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
 * /api/v1/doctor/videos/presign:
 *   post:
 *     summary: Request a presigned upload URL for a doctor short video (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Presigned upload URL and public playback URL
 */
doctorRouter.post(
  "/videos/presign",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const input = DoctorVideoPresignSchema.parse(req.body);
      const data = await presignDoctorVideoFile(req.user!, input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/videos/file/{id}/confirm:
 *   post:
 *     summary: Finalize a presigned short video upload (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Verified video file metadata and public URL
 */
doctorRouter.post(
  "/videos/file/:id/confirm",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const fileId = DoctorVideoFileIdParamSchema.parse(req.params.id);
      const data = await confirmDoctorVideoFile(req.user!, fileId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/videos/file/{id}:
 *   get:
 *     summary: Serve an uploaded doctor short video (public, supports HTTP Range)
 *     tags: [Doctors]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Video stream
 *       206:
 *         description: Partial video stream
 *       302:
 *         description: Redirect to signed cloud storage video URL
 *       404:
 *         description: Video not found
 */
doctorRouter.get("/videos/file/:id", async (req, res, next) => {
  try {
    const fileId = DoctorVideoFileIdParamSchema.parse(req.params.id);
    const delivery = await getDoctorVideoFileForServing(fileId);

    res.setHeader("Cache-Control", "private, max-age=60");
    res.redirect(302, delivery.url);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/doctor/videos:
 *   get:
 *     summary: List doctor health-tip videos for management (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of doctor videos
 */
doctorRouter.get(
  "/videos",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const query = DoctorVideoListQuerySchema.parse(req.query);
      const data = await listDoctorVideos(req.user!, query);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/videos:
 *   post:
 *     summary: Add a short video or video link to a doctor's profile (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Created doctor video
 */
doctorRouter.post(
  "/videos",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const input = DoctorVideoCreateSchema.parse(req.body);
      const data = await createDoctorVideo(req.user!, input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/videos/{videoId}:
 *   patch:
 *     summary: Update a doctor health-tip video (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Updated doctor video
 */
doctorRouter.patch(
  "/videos/:videoId",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const videoId = DoctorVideoIdParamSchema.parse(req.params.videoId);
      const input = DoctorVideoUpdateSchema.parse(req.body);
      const data = await updateDoctorVideo(req.user!, videoId, input);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/videos/{videoId}:
 *   delete:
 *     summary: Delete a doctor health-tip video (Admin, Hospital, or Doctor)
 *     tags: [Doctors]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Deleted doctor video
 */
doctorRouter.delete(
  "/videos/:videoId",
  AuthUser,
  requireRole("Admin", "Hospital", "Doctor"),
  async (req, res, next) => {
    try {
      const videoId = DoctorVideoIdParamSchema.parse(req.params.videoId);
      const data = await deleteDoctorVideo(req.user!, videoId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/doctor/public/{username}/videos:
 *   get:
 *     summary: List published health-tip videos for a doctor's public profile
 *     tags: [Doctors]
 *     responses:
 *       200:
 *         description: Published videos for the doctor
 */
doctorRouter.get("/public/:username/videos", async (req, res, next) => {
  try {
    const username = DoctorUsernameParamSchema.parse(req.params.username);
    const data = await listPublicDoctorVideosByUsername(username);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /api/v1/doctor/public/{username}:
 *   get:
 *     summary: Get a doctor's public profile by username without authentication
 *     description: Returns public profile details, experience, affiliated hospitals, published blog posts, and anonymized counts of cured/treated medical conditions without exposing any patient details.
 *     tags: [Doctors]
 *     parameters:
 *       - in: path
 *         name: username
 *         required: true
 *         schema:
 *           type: string
 *         example: "dr.sharma"
 *     responses:
 *       200:
 *         description: Public doctor profile
 *       404:
 *         description: Doctor profile not found
 */
doctorRouter.get("/public/:username", (req, res, next) =>
  handlePublicDoctorProfile(req.params.username, res, next),
);

/**
 * @swagger
 * /api/v1/doctor/{username}:
 *   get:
 *     summary: Get a doctor's public profile by username without authentication
 *     description: Returns public profile details, experience, affiliated hospitals, published blog posts, and anonymized counts of cured/treated medical conditions without exposing any patient details.
 *     tags: [Doctors]
 *     parameters:
 *       - in: path
 *         name: username
 *         required: true
 *         schema:
 *           type: string
 *         example: "dr.sharma"
 *     responses:
 *       200:
 *         description: Public doctor profile
 *       404:
 *         description: Doctor profile not found
 */
doctorRouter.get("/:username", (req, res, next) =>
  handlePublicDoctorProfile(req.params.username, res, next),
);

export default doctorRouter;

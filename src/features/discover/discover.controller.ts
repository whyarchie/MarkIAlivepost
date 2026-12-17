import express from "express";
import { AuthUser, requireRole } from "../../middleware/Auth";
import {
  discoverHealthcareMatches,
  discoverHealthcareMatchesStreaming,
} from "./discover.ai";
import { syncDiscoverVectorIndex } from "./discover.indexer";
import { createDiscoverRateLimiter } from "./discover.rateLimit";
import { DiscoverSearchRequestSchema } from "./discover.schema";

const discoverRouter = express.Router();
const discoverSearchRateLimit = createDiscoverRateLimiter();

/**
 * @swagger
 * tags:
 *   name: Discover
 *   description: Public RAG-powered hospital, doctor, and recovery-story discovery
 */

/**
 * @swagger
 * /api/v1/discover/search:
 *   post:
 *     summary: Search verified hospitals, doctors, and recovery blogs in natural language (Public)
 *     tags: [Discover]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [query]
 *             properties:
 *               query:
 *                 type: string
 *                 minLength: 4
 *                 maxLength: 500
 *                 example: "best hospital in Delhi that has cured type 2 diabetes"
 *               type:
 *                 type: string
 *                 enum: [ALL, HOSPITALS, DOCTORS]
 *                 default: ALL
 *               city:
 *                 type: string
 *                 example: "Delhi"
 *     responses:
 *       200:
 *         description: Grounded hospital and doctor recommendations with matched recovery stories
 *       400:
 *         description: Invalid search request
 *       429:
 *         description: Rate limit exceeded
 */
discoverRouter.post(
  "/search",
  discoverSearchRateLimit,
  async (req, res, next) => {
    try {
      const input = DiscoverSearchRequestSchema.parse(req.body);
      const data = await discoverHealthcareMatches(input);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @swagger
 * /api/v1/discover/search/stream:
 *   post:
 *     summary: Stream a natural-language healthcare search (Server-Sent Events)
 *     description: >
 *       Emits the AI summary incrementally, then the final grounded results:
 *       `event: summary` (data: {"delta": "..."}, repeated),
 *       `event: cards` (data: full DiscoverSearchResponse),
 *       `event: done`. On failure a single `event: error` is sent.
 *     tags: [Discover]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [query]
 *             properties:
 *               query:
 *                 type: string
 *                 minLength: 4
 *                 maxLength: 500
 *               type:
 *                 type: string
 *                 enum: [ALL, HOSPITALS, DOCTORS]
 *                 default: ALL
 *               city:
 *                 type: string
 *     responses:
 *       200:
 *         description: SSE stream of summary deltas followed by recommendation cards
 *       400:
 *         description: Invalid search request
 *       429:
 *         description: Rate limit exceeded
 */
discoverRouter.post(
  "/search/stream",
  discoverSearchRateLimit,
  async (req, res, next) => {
    let input;
    try {
      input = DiscoverSearchRequestSchema.parse(req.body);
    } catch (error) {
      next(error);
      return;
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const sendEvent = (event: string, payload: unknown): boolean =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);

    try {
      const data = await discoverHealthcareMatchesStreaming(input, {
        onSummaryDelta: (delta) => {
          sendEvent("summary", { delta });
        },
      });
      sendEvent("cards", data);
      res.write("event: done\ndata: {}\n\n");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Search failed unexpectedly";
      sendEvent("error", { message });
    } finally {
      res.end();
    }
  },
);

/**
 * @swagger
 * /api/v1/discover/reindex:
 *   post:
 *     summary: Incrementally re-index published blogs, hospitals, and doctors into pgvector (Admin Only)
 *     tags: [Discover]
 *     security: [{ cookieAuth: [] }, { bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Vector index synchronization summary
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Admin role required
 */
discoverRouter.post(
  "/reindex",
  AuthUser,
  requireRole("Admin"),
  async (_req, res, next) => {
    try {
      const data = await syncDiscoverVectorIndex();
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

export default discoverRouter;

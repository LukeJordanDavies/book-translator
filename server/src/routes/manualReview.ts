import { Router } from "express";
import type { TranslationOptions } from "../services/translationService.js";
import { getBookIdForTranslationBlock } from "../services/glossaryContextService.js";
import {
  manualReviewIntegrationService,
  ManualReviewError,
} from "../services/manualReviewIntegrationService.js";
import {
  runExclusiveTranslation,
  TranslationOperationConflictError,
} from "../services/translationOperationGuard.js";

const router = Router();
const allowedLanguages = new Set([
  "French", "Spanish", "German", "Italian", "English", "Japanese",
]);

function validSettings(value: unknown): value is TranslationOptions {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return typeof s.targetLanguage === "string" &&
    allowedLanguages.has(s.targetLanguage) &&
    (s.style === "literary" || s.style === "faithful") &&
    (s.contextMode === "previous" || s.contextMode === "none");
}

function validId(value: string): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function querySettings(query: Record<string, unknown>) {
  return {
    targetLanguage: query.targetLanguage,
    style: query.style,
    contextMode: query.contextMode,
  };
}

router.get("/chapter/:bookId/:chapterId", (req, res) => {
  const bookId = validId(req.params.bookId);
  const chapterId = req.params.chapterId;
  const settings = querySettings(req.query);
  if (bookId === null || !chapterId || chapterId.length > 500 || !validSettings(settings)) {
    res.status(400).json({ error: "Invalid chapter, book, or translation settings." });
    return;
  }
  try {
    const review = manualReviewIntegrationService.getChapterReview(bookId, chapterId, settings);
    if (!review) {
      res.status(404).json({ error: "Chapter not found." });
      return;
    }
    res.json(review);
  } catch (error) {
    console.error("Failed to get chapter review:", error);
    res.status(500).json({ error: "Could not load review status." });
  }
});

router.get("/book/:bookId", (req, res) => {
  const bookId = validId(req.params.bookId);
  const settings = querySettings(req.query);
  if (bookId === null || !validSettings(settings)) {
    res.status(400).json({ error: "Invalid book or translation settings." });
    return;
  }
  try {
    const summary = manualReviewIntegrationService.getBookReview(bookId, settings);
    if (!summary) {
      res.status(404).json({ error: "Book not found." });
      return;
    }
    res.json(summary);
  } catch (error) {
    console.error("Failed to get book review:", error);
    res.status(500).json({ error: "Could not load book review status." });
  }
});

router.post("/:blockId/release", async (req, res) => {
  const blockId = validId(req.params.blockId);
  const { settings, expectedVersion } = req.body ?? {};
  if (blockId === null || !validSettings(settings) || typeof expectedVersion !== "string") {
    res.status(400).json({ error: "Invalid passage, settings, or version." });
    return;
  }
  const bookId = getBookIdForTranslationBlock(blockId);
  if (bookId === null) {
    res.status(404).json({ error: "Passage not found." });
    return;
  }
  try {
    const result = await runExclusiveTranslation(
      bookId,
      settings,
      async () => manualReviewIntegrationService.releaseProtection(
        blockId, settings, expectedVersion
      )
    );
    res.json(result);
  } catch (error) {
    if (error instanceof TranslationOperationConflictError) {
      res.status(409).json({ error: error.message });
      return;
    }
    if (error instanceof ManualReviewError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error("Failed to release manual protection:", error);
    res.status(500).json({ error: "Could not release protection." });
  }
});

export default router;

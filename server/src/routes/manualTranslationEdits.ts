import { Router } from "express";
import type { TranslationOptions } from "../services/translationService.js";
import { getBookIdForTranslationBlock } from "../services/glossaryContextService.js";
import {
  manualTranslationEditService,
  ManualTranslationEditError,
} from "../services/manualTranslationEditService.js";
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
  const options = value as Record<string, unknown>;
  return typeof options.targetLanguage === "string" &&
    allowedLanguages.has(options.targetLanguage) &&
    (options.style === "literary" || options.style === "faithful") &&
    (options.contextMode === "previous" || options.contextMode === "none");
}

function parseId(value: string): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

router.get("/:blockId", (req, res) => {
  const blockId = parseId(req.params.blockId);
  if (blockId === null) {
    res.status(400).json({ error: "Invalid block ID" });
    return;
  }
  const settings = {
    targetLanguage: req.query.targetLanguage,
    style: req.query.style,
    contextMode: req.query.contextMode,
  };
  if (!validSettings(settings)) {
    res.status(400).json({ error: "Invalid translation settings" });
    return;
  }
  try {
    res.json(manualTranslationEditService.getPreview(blockId, settings));
  } catch (error) {
    if (error instanceof ManualTranslationEditError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error("Failed to prepare manual edit:", error);
    res.status(500).json({ error: "Could not load editable translation." });
  }
});

router.put("/:blockId", async (req, res) => {
  const blockId = parseId(req.params.blockId);
  if (blockId === null) {
    res.status(400).json({ error: "Invalid block ID" });
    return;
  }
  const { settings, expectedVersion, parts } = req.body ?? {};
  if (!validSettings(settings)) {
    res.status(400).json({ error: "Invalid translation settings" });
    return;
  }
  const bookId = getBookIdForTranslationBlock(blockId);
  if (bookId === null) {
    res.status(404).json({ error: "Passage not found" });
    return;
  }

  try {
    const result = await runExclusiveTranslation(
      bookId,
      settings,
      async () => manualTranslationEditService.saveEdit(
        blockId,
        settings,
        expectedVersion,
        parts
      )
    );
    res.json(result);
  } catch (error) {
    if (error instanceof TranslationOperationConflictError) {
      res.status(409).json({ error: error.message });
      return;
    }
    if (error instanceof ManualTranslationEditError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error("Failed to save manual translation edit:", error);
    res.status(500).json({ error: "Could not save the edited translation." });
  }
});

export default router;

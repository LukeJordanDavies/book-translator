import { createHash } from "node:crypto";
import db from "../database/database.js";
import { getTranslation } from "../database/translationRepository.js";
import type { TranslationOptions } from "./translationService.js";

export class ManualReviewError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 409,
    message: string
  ) {
    super(message);
    this.name = "ManualReviewError";
  }
}

interface ReviewRow {
  blockId: number;
  translatedText: string | null;
  translatedHtml: string | null;
  isManualEdit: number;
}

export interface ReviewBlockState {
  blockId: number;
  hasTranslation: boolean;
  exportable: boolean;
  isManualEdit: boolean;
}

export interface ReviewCounts {
  total: number;
  translated: number;
  missing: number;
  missingXhtml: number;
  manuallyCorrected: number;
  translationComplete: boolean;
}

export interface ChapterReview extends ReviewCounts {
  blocks: ReviewBlockState[];
}

export interface BookReview extends ReviewCounts {
  acknowledgedQualityIssues: number;
}

function summarize(rows: readonly ReviewRow[]) {
  const blocks: ReviewBlockState[] = rows.map((row) => {
    const hasTranslation = !!row.translatedText?.trim();
    const exportable = hasTranslation && !!row.translatedHtml?.trim();
    return {
      blockId: row.blockId,
      hasTranslation,
      exportable,
      isManualEdit: row.isManualEdit === 1,
    };
  });
  const translated = blocks.filter((b) => b.exportable).length;
  const missingXhtml = blocks.filter((b) => b.hasTranslation && !b.exportable).length;
  return {
    blocks,
    total: blocks.length,
    translated,
    missing: blocks.length - translated,
    missingXhtml,
    manuallyCorrected: blocks.filter((b) => b.isManualEdit).length,
    // Zero-block books are not exportable even if the raw count is zero.
    translationComplete: blocks.length > 0 && blocks.every((b) => b.exportable),
  };
}

function versionOf(text: string, html: string): string {
  // Exactly the same version algorithm as manualTranslationEditService.
  return createHash("sha256")
    .update(JSON.stringify([text, html]))
    .digest("hex");
}

export function createManualReviewIntegrationService(
  connection: typeof db = db
) {
  function getChapterReview(
    bookId: number,
    chapterId: string,
    settings: TranslationOptions
  ): ChapterReview | null {
    const chapter = connection.prepare(`
      SELECT id FROM chapters WHERE book_id = ? AND original_id = ?
    `).get(bookId, chapterId) as { id: number } | undefined;
    if (!chapter) return null;

    const rows = connection.prepare(`
      SELECT cb.id AS blockId,
             t.translated_text AS translatedText,
             t.translated_html AS translatedHtml,
             COALESCE(t.is_manual_edit, 0) AS isManualEdit
      FROM content_blocks cb
      LEFT JOIN translations t
        ON t.block_id = cb.id
       AND t.target_language = ?
       AND t.style = ?
       AND t.context_mode = ?
      WHERE cb.chapter_id = ?
        AND cb.type IN ('heading', 'paragraph')
        AND TRIM(cb.text) != ''
      ORDER BY cb.position
    `).all(
      settings.targetLanguage,
      settings.style,
      settings.contextMode,
      chapter.id
    ) as ReviewRow[];
    return summarize(rows);
  }

  function getBookReview(bookId: number, settings: TranslationOptions): BookReview | null {
    const book = connection.prepare("SELECT id FROM books WHERE id = ?")
      .get(bookId) as { id: number } | undefined;
    if (!book) return null;

    const rows = connection.prepare(`
      SELECT cb.id AS blockId,
             t.translated_text AS translatedText,
             t.translated_html AS translatedHtml,
             COALESCE(t.is_manual_edit, 0) AS isManualEdit
      FROM chapters c
      JOIN content_blocks cb ON cb.chapter_id = c.id
      LEFT JOIN translations t
        ON t.block_id = cb.id
       AND t.target_language = ?
       AND t.style = ?
       AND t.context_mode = ?
      WHERE c.book_id = ?
        AND cb.type IN ('heading', 'paragraph')
        AND TRIM(cb.text) != ''
      ORDER BY c.position, cb.position
    `).all(settings.targetLanguage, settings.style, settings.contextMode, bookId) as ReviewRow[];
    const counts = summarize(rows);

    const acknowledgement = connection.prepare(`
      SELECT COUNT(*) AS issueCount
      FROM translation_quality_reviews
      WHERE book_id = ? AND target_language = ?
        AND style = ? AND context_mode = ?
    `).get(
      bookId, settings.targetLanguage, settings.style, settings.contextMode
    ) as { issueCount: number };

    const { blocks: _blocks, ...summary } = counts;
    return {
      ...summary,
      acknowledgedQualityIssues: acknowledgement.issueCount,
    };
  }

  function releaseProtection(
    blockId: number,
    settings: TranslationOptions,
    expectedVersion: string
  ): { blockId: number; isManualEdit: false; translatedText: string } {
    if (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion)) {
      throw new ManualReviewError(400, "Invalid translation version.");
    }
    const saved = getTranslation({ blockId, ...settings }, connection);
    if (!saved || !saved.translated_text?.trim() || !saved.translated_html?.trim()) {
      throw new ManualReviewError(404, "Complete saved translation not found.");
    }
    if (versionOf(saved.translated_text, saved.translated_html) !== expectedVersion) {
      throw new ManualReviewError(409, "The translation changed. Reload before releasing protection.");
    }
    if (saved.is_manual_edit !== 1) {
      throw new ManualReviewError(409, "This translation is already unprotected.");
    }

    const change = connection.prepare(`
      UPDATE translations SET is_manual_edit = 0
      WHERE id = ? AND is_manual_edit = 1
        AND translated_text = ? AND translated_html = ?
    `).run(saved.id, saved.translated_text, saved.translated_html);
    if (change.changes !== 1) {
      throw new ManualReviewError(409, "Another operation changed this translation.");
    }
    // Release never rewrites either text representation.
    return { blockId, isManualEdit: false, translatedText: saved.translated_text };
  }

  return { getChapterReview, getBookReview, releaseProtection };
}

export const manualReviewIntegrationService = createManualReviewIntegrationService();

import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import { isTag, type AnyNode, type Text } from "domhandler";
import { SyntaxValidator } from "fast-xml-validator";

import db from "../database/database.js";
import { getTranslation } from "../database/translationRepository.js";
import { isCompleteSavedTranslation } from "./translationRecoveryService.js";
import type { TranslationOptions } from "./translationService.js";

export interface EditableTextPart {
  index: number;
  text: string;
}

export interface ManualEditPreview {
  blockId: number;
  version: string;
  translatedText: string;
  parts: EditableTextPart[];
}

export class ManualTranslationEditError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
    this.name = "ManualTranslationEditError";
  }
}

function validateXmlFragment(html: string): void {
  let isValid = false;

  try {
    const checked = SyntaxValidator.validate(
      `<manual-edit-root>${html}</manual-edit-root>`
    );

    isValid = checked === true;
  } catch {
    // Malformed XHTML can cause the validator
    // to throw instead of returning a result.
    isValid = false;
  }

  if (!isValid) {
    throw new ManualTranslationEditError(
      422,
      "Saved translation contains invalid XHTML; manual editing is unavailable."
    );
  }
}

function parseEditableFragment(html: string) {
  validateXmlFragment(html);
  const $ = cheerio.load(
    `<manual-edit-root>${html}</manual-edit-root>`,
    { xmlMode: true }
  );
  const root = $("manual-edit-root").first();
  if (!root.length) {
    throw new ManualTranslationEditError(422, "Translation root not found.");
  }

  const nodes: Text[] = [];
  const visit = (node: AnyNode): void => {
    if (node.type === "text") {
      // Retain whitespace-only nodes unchanged. These can contain
      // important spaces between inline formatting elements.
      if (node.data.trim().length > 0) nodes.push(node);
      return;
    }
    if (isTag(node)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const node of root.contents().toArray()) visit(node);
  return { $, root, nodes };
}

function versionOf(text: string, html: string): string {
  return createHash("sha256")
    .update(JSON.stringify([text, html]))
    .digest("hex");
}

function partsOf(nodes: readonly Text[]): EditableTextPart[] {
  return nodes.map((node, index) => ({ index, text: node.data }));
}

export function createManualTranslationEditService(
  connection: typeof db = db
) {
  function getPreview(
    blockId: number,
    settings: TranslationOptions
  ): ManualEditPreview {
    const saved = getTranslation({ blockId, ...settings }, connection);
    if (!isCompleteSavedTranslation(saved)) {
      throw new ManualTranslationEditError(
        404,
        "This passage has no complete saved translation to edit."
      );
    }

    const parsed = parseEditableFragment(saved.translated_html!);
    if (parsed.nodes.length === 0) {
      throw new ManualTranslationEditError(422, "No editable text was found.");
    }
    return {
      blockId,
      version: versionOf(saved.translated_text, saved.translated_html!),
      translatedText: saved.translated_text,
      parts: partsOf(parsed.nodes),
    };
  }

  function saveEdit(
    blockId: number,
    settings: TranslationOptions,
    expectedVersion: string,
    parts: EditableTextPart[]
  ): ManualEditPreview {
    if (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion)) {
      throw new ManualTranslationEditError(400, "Invalid edit version.");
    }
    if (!Array.isArray(parts) || parts.length > 1000) {
      throw new ManualTranslationEditError(400, "Invalid edited text sections.");
    }

    // The API route holds the same book/settings lock used by the
    // full-book worker. The SQL UPDATE also uses an optimistic guard.
    const saved = getTranslation({ blockId, ...settings }, connection);
    if (!isCompleteSavedTranslation(saved)) {
      throw new ManualTranslationEditError(404, "Saved translation not found.");
    }
    if (versionOf(saved.translated_text, saved.translated_html!) !== expectedVersion) {
      throw new ManualTranslationEditError(
        409,
        "This translation changed while you were editing. Reload and try again."
      );
    }

    const parsed = parseEditableFragment(saved.translated_html!);
    if (parts.length !== parsed.nodes.length) {
      throw new ManualTranslationEditError(400, "Edited text sections do not match the XHTML.");
    }
    let totalCharacters = 0;
    for (let i = 0; i < parsed.nodes.length; i++) {
      const part = parts[i];
      if (
        !part || part.index !== i || typeof part.text !== "string" ||
        !part.text.trim() || part.text.length > 10000
      ) {
        throw new ManualTranslationEditError(400, `Invalid text section ${i + 1}.`);
      }
      totalCharacters += part.text.length;
    }
    if (totalCharacters > 50000) {
      throw new ManualTranslationEditError(400, "Edited passage is too long.");
    }

    for (let i = 0; i < parsed.nodes.length; i++) {
      // Only modify XML text nodes: tags, attributes, URLs, images and
      // formatting boundaries cannot be edited by the client.
      parsed.nodes[i].data = parts[i].text;
    }

    const translatedHtml = parsed.root.html() ?? "";
    validateXmlFragment(translatedHtml);
    const translatedText = parsed.root.text();
    if (!translatedText.trim()) {
      throw new ManualTranslationEditError(400, "Translation cannot be empty.");
    }

    const result = connection.prepare(`
      UPDATE translations
      SET
        translated_text = ?,
        translated_html = ?,
        is_manual_edit = 1,
        created_at = CURRENT_TIMESTAMP
      WHERE id = ?
        AND translated_html = ?
        AND translated_text = ?
    `).run(
      translatedText,
      translatedHtml,
      saved.id,
      saved.translated_html,
      saved.translated_text
    );

    if (result.changes !== 1) {
      throw new ManualTranslationEditError(
        409,
        "Another operation updated this translation. Reload before editing."
      );
    }
    return {
      blockId,
      translatedText,
      version: versionOf(translatedText, translatedHtml),
      parts: partsOf(parsed.nodes),
    };
  }

  return { getPreview, saveEdit };
}

export const manualTranslationEditService = createManualTranslationEditService();

import path from "node:path";
import JSZip from "jszip";
import * as cheerio from "cheerio";
import { isTag } from "domhandler";
import { SyntaxValidator } from "fast-xml-validator";
import { LANGUAGE_CODES } from "./epubMetadataService.js";
import type { EpubReferenceIssue } from "./epubReferenceValidationService.js";

const ISSUE_KIND = "modified_navigation_metadata" as const;
const NCX_MEDIA = "application/x-dtbncx+xml";

type Item = { id: string; href: string; mediaType: string; properties: string };
type SpineEntry = { idref: string; linear: string };
type Snapshot = {
  version: string;
  identifierId: string;
  identifier: string;
  title: string;
  language: string;
  modified: string;
  manifest: Item[];
  spine: SpineEntry[];
  spineToc: string;
  guide: string[];
  navPaths: string[];
  ncxPaths: string[];
};

function addIssue(
  issues: EpubReferenceIssue[], file: string,
  reference: string, message: string
): void {
  issues.push({ kind: ISSUE_KIND, file, reference, message });
}

function safeArchivePath(base: string, href: string): string | null {
  if (/^[a-z][a-z\d+.-]*:/iu.test(href) || href.startsWith("//")) return null;
  const pathPart = href.split("#", 1)[0].split("?", 1)[0];
  if (pathPart.startsWith("/")) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(pathPart); } catch { return null; }
  const resolved = decoded
    ? path.posix.normalize(path.posix.join(path.posix.dirname(base), decoded))
    : base;
  if (resolved === ".." || resolved.startsWith("../") || resolved.startsWith("/")) return null;
  return resolved;
}

async function xmlDocument(zip: JSZip, filename: string): Promise<cheerio.CheerioAPI | null> {
  const file = zip.file(filename);
  if (!file) return null;
  const xml = await file.async("string");
  if (SyntaxValidator.validate(xml) !== true) return null;
  return cheerio.load(xml, { xmlMode: true });
}

async function packagePaths(zip: JSZip): Promise<string[] | null> {
  const $ = await xmlDocument(zip, "META-INF/container.xml");
  if (!$) return null;
  return $("rootfile[full-path]").toArray()
    .map((element) => $(element).attr("full-path") ?? "")
    .filter(Boolean);
}

function attrList(value: string): string {
  return value.split(/\s+/u).filter(Boolean).sort().join(" ");
}

async function snapshotPackage(zip: JSZip, filename: string): Promise<Snapshot | null> {
  const $ = await xmlDocument(zip, filename);
  if (!$) return null;
  const packageEl = $("package").first();
  const metadata = packageEl.children("metadata").first();
  if (!packageEl.length || !metadata.length) return null;
  const identifierId = packageEl.attr("unique-identifier") ?? "";
  const identifiers = metadata.children("dc\\:identifier");
  const primary = identifiers.filter((_i, element) => $(element).attr("id") === identifierId).first();
  const modified = metadata.children("meta")
    .filter((_i, element) =>
      $(element).attr("property") === "dcterms:modified" &&
      $(element).attr("refines") === undefined
    ).first().text().trim();

  const manifest: Item[] = $("manifest > item").toArray().map((element) => ({
    id: $(element).attr("id") ?? "",
    href: $(element).attr("href") ?? "",
    mediaType: $(element).attr("media-type") ?? "",
    properties: attrList($(element).attr("properties") ?? ""),
  })).sort((a, b) => a.id.localeCompare(b.id));

  const spine: SpineEntry[] = $("spine > itemref").toArray().map((element) => ({
    idref: $(element).attr("idref") ?? "",
    linear: $(element).attr("linear") ?? "yes",
  }));

  const guide = $("guide > reference").toArray().map((element) =>
    JSON.stringify([$(element).attr("type") ?? "", $(element).attr("href") ?? ""])
  ).sort();

  const resourcePaths = (predicate: (item: Item) => boolean): string[] =>
    manifest.filter(predicate).map((item) => safeArchivePath(filename, item.href) ?? "")
      .sort();

  return {
    version: packageEl.attr("version") ?? "",
    identifierId,
    identifier: primary.text().trim(),
    title: metadata.children("dc\\:title").first().text().trim(),
    language: metadata.children("dc\\:language").first().text().trim(),
    modified,
    manifest,
    spine,
    spineToc: $("spine").first().attr("toc") ?? "",
    guide,
    navPaths: resourcePaths((item) => item.properties.split(" ").includes("nav")),
    ncxPaths: resourcePaths((item) => item.mediaType === NCX_MEDIA),
  };
}

type NavEntry = { type: string; id: string; links: Array<{ href: string; depth: number }> };

function epub3Navigation($: cheerio.CheerioAPI): NavEntry[] {
  return $("nav").toArray().map((element) => {
    const nav = $(element);
    const links = nav.find("a[href]").toArray().map((anchor) => ({
      href: $(anchor).attr("href") ?? "",
      depth: $(anchor).parents("ol, ul").length,
    }));
    return {
      type: attrList(nav.attr("epub:type") ?? ""),
      id: nav.attr("id") ?? "",
      links,
    };
  });
}

type NcxEntry = { id: string; src: string; playOrder: string; depth: number };
function epub2Ncx($: cheerio.CheerioAPI): NcxEntry[] {
  return $("navMap navPoint").toArray().map((element) => ({
    id: $(element).attr("id") ?? "",
    src: $(element).children("content").first().attr("src") ?? "",
    playOrder: $(element).attr("playOrder") ?? "",
    depth: $(element).parents("navPoint").length,
  }));
}

async function verifyLink(
  zip: JSZip, base: string, href: string, issues: EpubReferenceIssue[]
): Promise<void> {
  const destination = safeArchivePath(base, href);
  if (!destination) {
    addIssue(issues, base, href, "Invalid or unsafe navigation destination.");
    return;
  }
  const destinationFile = zip.file(destination);
  if (!destinationFile) {
    addIssue(issues, base, href, "Navigation target file is missing.");
    return;
  }
  const fragmentPart = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
  let fragment = "";
  try { fragment = decodeURIComponent(fragmentPart); }
  catch { addIssue(issues, base, href, "Navigation fragment cannot be decoded."); return; }
  if (!fragment || fragment.startsWith("epubcfi(") || !/\.(xhtml|html|htm)$/iu.test(destination)) return;
  const $ = await xmlDocument(zip, destination);
  if (!$) {
    addIssue(issues, base, href, "Navigation target is not valid XML.");
    return;
  }
  const found = $("*").toArray().some((node) =>
    isTag(node) && (
      $(node).attr("id") === fragment ||
      (node.name.toLowerCase() === "a" && $(node).attr("name") === fragment)
    )
  );
  if (!found) addIssue(issues, base, href, "Navigation target anchor is missing.");
}

/**
 * Compare publication-level navigation and metadata without comparing
 * translated labels. No EPUB files or source translations are modified.
 */
export async function inspectEpubNavigationMetadataIntegrity(
  originalZip: JSZip,
  exportedZip: JSZip,
  targetLanguage: string
): Promise<EpubReferenceIssue[]> {
  const issues: EpubReferenceIssue[] = [];
  const expectedLanguage = LANGUAGE_CODES[targetLanguage];
  if (!expectedLanguage) {
    addIssue(issues, "(archive)", targetLanguage, "Unsupported target language.");
    return issues;
  }

  const [sourcePaths, outputPaths] = await Promise.all([
    packagePaths(originalZip), packagePaths(exportedZip),
  ]);
  if (!sourcePaths?.length || !outputPaths?.length) {
    addIssue(issues, "META-INF/container.xml", "rootfile", "Package document reference is missing or invalid.");
    return issues;
  }
  if (JSON.stringify(sourcePaths) !== JSON.stringify(outputPaths)) {
    addIssue(issues, "META-INF/container.xml", "rootfile", "OPF package paths changed during export.");
  }

  for (const filename of sourcePaths) {
    const [before, after] = await Promise.all([
      snapshotPackage(originalZip, filename), snapshotPackage(exportedZip, filename),
    ]);
    if (!before || !after) {
      addIssue(issues, filename, filename, "OPF document is missing or malformed.");
      continue;
    }
    if (before.version !== after.version) {
      addIssue(issues, filename, "version", "EPUB package version changed.");
    }
    if (!after.identifierId || !after.identifier) {
      addIssue(issues, filename, "dc:identifier", "The primary publication identifier is missing or its ID reference is broken.");
    } else if (before.identifierId !== after.identifierId || before.identifier !== after.identifier) {
      addIssue(issues, filename, "dc:identifier", "The primary identifier changed unexpectedly.");
    }
    if (!after.title) {
      addIssue(issues, filename, "dc:title", "The publication title is missing.");
    }
    if (after.language !== expectedLanguage) {
      addIssue(issues, filename, "dc:language", `Expected publication language ${expectedLanguage}, received ${after.language || "(missing)"}.`);
    }
    if (after.version.startsWith("3") &&
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/u.test(after.modified)) {
      addIssue(issues, filename, "dcterms:modified", "EPUB 3 requires a UTC last-modified timestamp.");
    }
    if (JSON.stringify(before.manifest) !== JSON.stringify(after.manifest)) {
      addIssue(issues, filename, "manifest", "The OPF manifest resources or their properties changed.");
    }
    if (JSON.stringify(before.spine) !== JSON.stringify(after.spine) || before.spineToc !== after.spineToc) {
      addIssue(issues, filename, "spine", "The EPUB reading order or spine navigation reference changed.");
    }
    if (JSON.stringify(before.guide) !== JSON.stringify(after.guide)) {
      addIssue(issues, filename, "guide", "EPUB 2 guide references changed.");
    }
    for (const item of after.manifest) {
      const resource = safeArchivePath(filename, item.href);
      if (!resource || !exportedZip.file(resource)) {
        addIssue(issues, filename, item.href, `OPF manifest resource is missing or invalid (${item.id}).`);
      }
    }
    if (after.version.startsWith("2") &&
        !after.manifest.some((item) => item.id === after.spineToc && item.mediaType === NCX_MEDIA)) {
      addIssue(issues, filename, "spine toc", "EPUB 2 spine toc does not point to an NCX manifest item.");
    }

    if (after.version.startsWith("3") && after.navPaths.length !== 1) {
      addIssue(issues, filename, "manifest properties=nav", "EPUB 3 requires one navigation document in the manifest.");
    }
    if (after.version.startsWith("2") && after.ncxPaths.length === 0) {
      addIssue(issues, filename, "NCX", "EPUB 2 requires an NCX navigation document.");
    }

    for (const navPath of before.navPaths) {
      if (!navPath) continue;
      const [sourceNav, outputNav] = await Promise.all([
        xmlDocument(originalZip, navPath), xmlDocument(exportedZip, navPath),
      ]);
      if (!sourceNav || !outputNav) {
        addIssue(issues, navPath, navPath, "The EPUB 3 navigation document is missing or malformed.");
        continue;
      }
      const sourceRecords = epub3Navigation(sourceNav);
      const outputRecords = epub3Navigation(outputNav);
      if (!outputRecords.some((record) => record.type.split(" ").includes("toc"))) {
        addIssue(issues, navPath, "toc", "The EPUB 3 table of contents is missing.");
      }
      if (JSON.stringify(sourceRecords) !== JSON.stringify(outputRecords)) {
        addIssue(issues, navPath, "nav", "Navigation sections, link destinations or order changed. Translated labels are allowed.");
      }
      for (const record of outputRecords) {
        for (const link of record.links) {
          await verifyLink(exportedZip, navPath, link.href, issues);
        }
      }
      const html = outputNav("html").first();
      if (html.attr("lang") !== expectedLanguage || html.attr("xml:lang") !== expectedLanguage) {
        addIssue(issues, navPath, "html lang", `Navigation XHTML must declare ${expectedLanguage} in both lang and xml:lang.`);
      }
    }
    for (const ncxPath of before.ncxPaths) {
      if (!ncxPath) continue;
      const [sourceNcx, outputNcx] = await Promise.all([
        xmlDocument(originalZip, ncxPath), xmlDocument(exportedZip, ncxPath),
      ]);
      if (!sourceNcx || !outputNcx) {
        addIssue(issues, ncxPath, ncxPath, "The NCX navigation file is missing or malformed.");
        continue;
      }
      const sourceRecords = epub2Ncx(sourceNcx);
      const outputRecords = epub2Ncx(outputNcx);
      const ncxUid = outputNcx('head meta[name="dtb:uid"]').first().attr("content") ?? "";
      if (after.version.startsWith("2") && ncxUid !== after.identifier) {
        addIssue(issues, ncxPath, "dtb:uid", "NCX dtb:uid does not match the primary publication identifier.");
      }
      if (JSON.stringify(sourceRecords) !== JSON.stringify(outputRecords)) {
        addIssue(issues, ncxPath, "navMap", "NCX chapter destinations, IDs or reading order changed.");
      }
      for (const record of outputRecords) {
        if (record.src) await verifyLink(exportedZip, ncxPath, record.src, issues);
      }
    }
  }
  return issues;
}

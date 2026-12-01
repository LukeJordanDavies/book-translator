#!/usr/bin/env python3
"""Offline EPUB 3 conformance and source/export comparison for the Silver Vale E2E test.

Python 3 standard library only. Does not mutate EPUBs, the app database, or any jobs.
EPUBCheck (external executable) is required for a complete release validation.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import subprocess
import sys
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET
import zipfile

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ORIGINAL = REPO_ROOT / "scripts/e2e/fixtures/silver-vale-e2e.epub"
DEFAULT_E2E_RESULT = REPO_ROOT / "release-reports/e2e-translation-result.json"
DEFAULT_REPORT = REPO_ROOT / "release-reports/reader-compatibility-report.json"
DEFAULT_CHECKLIST = REPO_ROOT / "release-reports/reader-compatibility-checklist.md"
OPF_NS = "http://www.idpf.org/2007/opf"
DC_NS = "http://purl.org/dc/elements/1.1/"
XHTML_NS = "http://www.w3.org/1999/xhtml"
CONTAINER_NS = "urn:oasis:names:tc:opendocument:xmlns:container"
EPUB_NS = "http://www.idpf.org/2007/ops"
MANUAL_CORRECTION = "Mira conservait exactement trois pièces d'argent dans sa poche."
XML_BYTES_LIMIT = 12 * 1024 * 1024


class CheckError(Exception):
    pass


def record(checks: list[dict], key: str, passed: bool, detail: str) -> None:
    checks.append({"id": key, "passed": bool(passed), "detail": str(detail)})


def read_member(z: zipfile.ZipFile, name: str) -> bytes:
    try:
        info = z.getinfo(name)
    except KeyError as exc:
        raise CheckError(f"Missing EPUB file: {name}") from exc
    if info.file_size > XML_BYTES_LIMIT:
        raise CheckError(f"XML file is too large to inspect: {name}")
    return z.read(name)


def parse_member(z: zipfile.ZipFile, name: str) -> ET.Element:
    try:
        return ET.fromstring(read_member(z, name))
    except ET.ParseError as exc:
        raise CheckError(f"Invalid XML in {name}: {exc}") from exc


def safe_target(base: str, href: str) -> tuple[str, str]:
    """Resolve a local link relative to its containing document; reject escape paths."""
    ref = urlsplit(href)
    if ref.scheme or ref.netloc or not ref.path:
        raise CheckError(f"Expected local path reference, got {href!r} in {base}")
    path = unquote(ref.path)
    if path.startswith("/") or "\\" in path or "\x00" in path:
        raise CheckError(f"Unsafe EPUB path {href!r}")
    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(base), path))
    if resolved == ".." or resolved.startswith("../"):
        raise CheckError(f"EPUB reference escapes archive: {href!r}")
    return resolved, unquote(ref.fragment)


def spine_and_manifest(z: zipfile.ZipFile) -> dict:
    rootfiles = parse_member(z, "META-INF/container.xml").findall(
        f".//{{{CONTAINER_NS}}}rootfile"
    )
    if len(rootfiles) != 1:
        raise CheckError("Expected exactly one OPF rootfile")
    opf_path = rootfiles[0].get("full-path", "")
    if (not opf_path or opf_path.startswith("/") or opf_path.startswith("../")
            or "\\" in opf_path or opf_path not in z.namelist()):
        raise CheckError("Container references a missing/unsafe OPF package")
    package = parse_member(z, opf_path)
    if package.tag != f"{{{OPF_NS}}}package":
        raise CheckError("OPF package does not have the correct namespace")
    manifest = {}
    for item in package.findall(f".//{{{OPF_NS}}}manifest/{{{OPF_NS}}}item"):
        identity = item.get("id")
        if not identity or identity in manifest:
            raise CheckError("Manifest item IDs must be unique and nonempty")
        raw_href = item.get("href", "")
        resolved, fragment = safe_target(opf_path, raw_href)
        if fragment:
            raise CheckError(f"Manifest resources cannot contain fragment IDs: {raw_href}")
        if resolved not in z.namelist():
            raise CheckError(f"Manifest resource {identity!r} missing: {resolved}")
        manifest[identity] = {
            "href": raw_href,
            "path": resolved,
            "media_type": item.get("media-type", ""),
            "properties": sorted(item.get("properties", "").split()),
        }
    ids = [element.get("idref") for element in package.findall(
        f".//{{{OPF_NS}}}spine/{{{OPF_NS}}}itemref")]
    if not ids or any(ref not in manifest for ref in ids):
        raise CheckError("Spine is empty or has invalid manifest references")
    identifiers = ["".join(n.itertext()).strip() for n in package.findall(
        f".//{{{DC_NS}}}identifier")]
    if not identifiers or not all(identifiers):
        raise CheckError("Missing or blank publication identifier")
    unique_id = package.get("unique-identifier", "")
    primary_identifier = next(("".join(n.itertext()).strip() for n in package.findall(
        f".//{{{DC_NS}}}identifier") if n.get("id") == unique_id), None)
    if not primary_identifier:
        raise CheckError("Primary unique-identifier does not reference a dc:identifier")
    title = ["".join(n.itertext()).strip() for n in package.findall(f".//{{{DC_NS}}}title")]
    if not title or not title[0]:
        raise CheckError("Missing publication title")
    language = ["".join(n.itertext()).strip() for n in package.findall(
        f".//{{{DC_NS}}}language")]
    if not language:
        raise CheckError("Missing publication language")
    modified = ["".join(n.itertext()).strip() for n in package.findall(
        f".//{{{OPF_NS}}}meta") if n.get("property") == "dcterms:modified"]
    navs = [i["path"] for i in manifest.values() if "nav" in i["properties"]]
    if package.get("version", "").startswith("3") and len(navs) != 1:
        raise CheckError("EPUB 3 requires exactly one nav manifest item")
    return {
        "opf_path": opf_path, "package": package,
        "version": package.get("version", ""),
        "manifest": manifest, "spine": ids,
        "identifiers": identifiers, "primary_identifier": primary_identifier,
        "title": title[0], "language": language, "modified": modified,
        "navigation": navs,
    }


def local_anchors(z: zipfile.ZipFile, name: str) -> list[str]:
    """Ordered local hyperlinks; only the href is compared, not translated labels."""
    root = parse_member(z, name)
    result = []
    for element in root.iter():
        if element.tag != f"{{{XHTML_NS}}}a":
            continue
        href = element.get("href", "")
        if href and not urlsplit(href).scheme and not href.startswith("//"):
            result.append(href)
    return result


def check_internal_links(z: zipfile.ZipFile, path: str) -> None:
    root = parse_member(z, path)
    for element in root.iter():
        if element.tag != f"{{{XHTML_NS}}}a":
            continue
        href = element.get("href", "")
        if not href or href.startswith("//") or urlsplit(href).scheme:
            continue
        parts = urlsplit(href)
        if parts.path:
            target, fragment = safe_target(path, href)
        else:
            target, fragment = path, unquote(parts.fragment)
        if target not in z.namelist():
            raise CheckError(f"Broken local link from {path}: {href}")
        if fragment:
            target_root = parse_member(z, target)
            ids = {n.get("id") for n in target_root.iter() if n.get("id")}
            if fragment not in ids:
                raise CheckError(f"Missing link destination #{fragment} in {target}")


def xhtml_inventory(z: zipfile.ZipFile, path: str) -> dict:
    root = parse_member(z, path)
    images = []
    for img in root.findall(f".//{{{XHTML_NS}}}img"):
        src = img.get("src", "")
        target, fragment = safe_target(path, src)
        if fragment or target not in z.namelist():
            raise CheckError(f"Broken image reference in {path}: {src}")
        images.append((src, bool(img.get("alt", "").strip())))
    return {
        "ids": sorted(n.get("id") for n in root.iter() if n.get("id")),
        "emphasis": len(root.findall(f".//{{{XHTML_NS}}}em")),
        "strong": len(root.findall(f".//{{{XHTML_NS}}}strong")),
        "figcaptions": len(root.findall(f".//{{{XHTML_NS}}}figcaption")),
        "images": images,
        "note_links": len([n for n in root.findall(f".//{{{XHTML_NS}}}a")
                           if "noteref" in n.get(f"{{{EPUB_NS}}}type", "").split()]),
        "footnotes": len([n for n in root.findall(f".//{{{XHTML_NS}}}aside")
                          if "footnote" in n.get(f"{{{EPUB_NS}}}type", "").split()]),
        "text": " ".join(" ".join(root.itertext()).split()),
    }


def digest_member(z: zipfile.ZipFile, name: str) -> str:
    h = hashlib.sha256()
    with z.open(name, "r") as stream:
        while chunk := stream.read(65536):
            h.update(chunk)
    return h.hexdigest()


def check_export(original: Path, translated: Path, target_lang: str = "fr") -> list[dict]:
    """Structural comparison; records independent check outcomes rather than hiding failures."""
    checks = []
    if not original.is_file() or not translated.is_file():
        raise CheckError("Original or translated EPUB does not exist")
    with zipfile.ZipFile(original) as source, zipfile.ZipFile(translated) as output:
        for label, zipfile_obj in (("original", source), ("translated", output)):
            names = zipfile_obj.namelist()
            if len(names) != len(set(names)):
                raise CheckError(f"{label} EPUB contains duplicate ZIP entry names")
            if "mimetype" not in names or zipfile_obj.read("mimetype") != b"application/epub+zip":
                raise CheckError(f"{label} EPUB has invalid mimetype")
            if names[0] != "mimetype" or zipfile_obj.getinfo("mimetype").compress_type != zipfile.ZIP_STORED:
                raise CheckError(f"{label} EPUB must have an uncompressed first mimetype entry")
        src, out = spine_and_manifest(source), spine_and_manifest(output)
        record(checks, "opf_package", src["opf_path"] == out["opf_path"] and src["version"] == out["version"],
               "OPF location and EPUB version preserved" if src["opf_path"] == out["opf_path"] and src["version"] == out["version"] else "OPF location or EPUB version changed")
        record(checks, "publication_identifier", src["primary_identifier"] == out["primary_identifier"] and src["identifiers"] == out["identifiers"],
               "Publication identifier preserved" if src["identifiers"] == out["identifiers"] else "Publication identifier changed")
        record(checks, "metadata_language", target_lang.lower() in [l.lower() for l in out["language"]],
               f"Export declares language {out['language']}; expected {target_lang}")
        record(checks, "modified_metadata", bool(out["modified"]) and all(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value) for value in out["modified"]),
               "Export has a UTC EPUB 3 modification timestamp" if out["modified"] else "Missing EPUB 3 dcterms:modified")
        record(checks, "manifest", src["manifest"] == out["manifest"],
               "Manifest IDs, hrefs, media types and properties preserved" if src["manifest"] == out["manifest"] else "OPF manifest changed")
        record(checks, "spine", src["spine"] == out["spine"],
               "Chapter reading order preserved" if src["spine"] == out["spine"] else "Chapter reading order changed")
        record(checks, "zip_resources", set(source.namelist()).issubset(set(output.namelist())),
               "Original resources still present" if set(source.namelist()).issubset(set(output.namelist())) else "One or more original EPUB archive files are missing")
        nav_ok = src["navigation"] == out["navigation"]
        nav_detail = "EPUB 3 navigation document preserved"
        if nav_ok:
            for nav in src["navigation"]:
                try:
                    if local_anchors(source, nav) != local_anchors(output, nav):
                        nav_ok, nav_detail = False, f"Navigation link destinations/order changed: {nav}"
                        break
                    check_internal_links(output, nav)
                except CheckError as error:
                    nav_ok, nav_detail = False, str(error)
                    break
        else:
            nav_detail = "EPUB 3 navigation resource changed"
        record(checks, "navigation", nav_ok, nav_detail)
        source_xhtml = {i["path"] for i in src["manifest"].values() if i["media_type"] == "application/xhtml+xml"}
        content_ok = True
        first_content_error = None
        for item in sorted(source_xhtml):
            try:
                if item not in output.namelist():
                    raise CheckError(f"Missing XHTML file: {item}")
                a = xhtml_inventory(source, item)
                b = xhtml_inventory(output, item)
                for field in ("ids", "emphasis", "strong", "figcaptions", "images", "note_links", "footnotes"):
                    if a[field] != b[field]:
                        raise CheckError(f"XHTML structure changed: {item}, {field}")
                if local_anchors(source, item) != local_anchors(output, item):
                    raise CheckError(f"Inline hyperlink destinations changed: {item}")
                check_internal_links(output, item)
            except CheckError as error:
                content_ok = False
                first_content_error = str(error)
                break
        record(checks, "xhtml_content", content_ok, first_content_error or "XHTML IDs, inline formatting, figures, footnotes and links preserved")
        language_ok = True
        language_error = None
        for item in sorted(source_xhtml):
            try:
                html = parse_member(output, item)
                declared = [html.get("{http://www.w3.org/XML/1998/namespace}lang"), html.get("lang")]
                declared = [code for code in declared if code]
                if not declared or any(code.lower().split("-")[0] != target_lang.lower().split("-")[0] for code in declared):
                    raise CheckError(f"Incorrect or missing XHTML document language in {item}: {declared}")
            except CheckError as error:
                language_ok, language_error = False, str(error)
                break
        record(checks, "xhtml_language", language_ok, language_error or "XHTML root language declarations match the translation language")
        assets_ok = True
        asset_issue = None
        for item in src["manifest"].values():
            if not item["media_type"].startswith("image/"):
                continue
            name = item["path"]
            if name not in output.namelist() or digest_member(source, name) != digest_member(output, name):
                assets_ok, asset_issue = False, f"Embedded image changed or missing: {name}"
                break
        record(checks, "image_bytes", assets_ok, asset_issue or "Embedded image data unchanged")
        chapter1 = next((name for name in output.namelist() if name.endswith("/Text/ch1.xhtml")), None)
        has_edit = False
        if chapter1:
            try:
                text = xhtml_inventory(output, chapter1)["text"]
                has_edit = MANUAL_CORRECTION in text
            except CheckError:
                pass
        record(checks, "manual_correction", has_edit,
               "Saved French manual correction appears in exported XHTML" if has_edit else "Expected protected manual correction not found in chapter 1")
    return checks


def run_epubcheck(path: Path, command: str = "epubcheck") -> dict:
    binary = shutil.which(command)
    if not binary:
        return {"status": "failed", "code": None, "details": "EPUBCheck executable not found. Install with: brew install epubcheck", "output": ""}
    try:
        completed = subprocess.run([binary, str(path)], text=True, capture_output=True, timeout=180)
        return {"status": "passed" if completed.returncode == 0 else "failed",
                "code": completed.returncode,
                "details": f"EPUBCheck returned exit code {completed.returncode}",
                "output": (completed.stdout + "\n" + completed.stderr)[-30000:]}
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"status": "failed", "code": None, "details": str(exc), "output": ""}


def make_checklist(translated: Path, report: Path) -> str:
    tests = [
        "Book opens without a warning or missing-file error",
        "Book title and French language display correctly (this fixture has no cover image)",
        "Table of contents navigates to chapters 1 and 2 in the correct order",
        "Chapter text is legible and flows correctly when font size is increased",
        "Italic dialogue in chapter 1 is formatted correctly",
        "Bridge illustration appears at the correct place with caption",
        "Footnote marker in chapter 2 opens or jumps to the correct footnote",
        "French manual correction about three silver coins is present",
        "No blank pages, missing paragraphs, text clipping or unexpected layout changes",
    ]
    lines = [
        "# EPUB reader compatibility: manual sign-off", "",
        f"**File:** `{translated}`", "",
        f"**Automated report:** `{report}`", "",
        "**Manual status: NOT_TESTED**", "",
        "**Rule:** Automated structure and EPUBCheck results do not certify visual rendering. Open the exported EPUB separately in each reader. Record any failures and the reader version before marking this step complete.", "",
    ]
    for reader, link in [
        ("Apple Books (macOS)", "https://support.apple.com/guide/books/ibkseed72068/mac"),
        ("Thorium Reader (macOS)", "https://www.edrlab.org/software/thorium-reader/"),
        ("calibre E-book viewer (macOS)", "https://manual.calibre-ebook.com/en/viewer.html"),
    ]:
        lines += [f"## {reader}", f"Official guide: {link}", "", "Version/build: __________", ""]
        lines += [f"- [ ] {test}" for test in tests]
        lines += ["", "Notes / screenshots / differences: __________", ""]
    lines += ["## Final release decision", "", "- [ ] The translated EPUB passes EPUBCheck with 0 errors", "- [ ] All critical reader checks pass", "- [ ] No unresolved glossary or literary-quality warnings remain", "- [ ] Any reader-specific noncritical differences are documented", "", "Reviewed by: __________", "Date: __________", ""]
    return "\n".join(lines)


def locate_export(args) -> Path:
    if args.epub:
        return Path(args.epub).expanduser().resolve()
    if not DEFAULT_E2E_RESULT.exists():
        raise CheckError("Could not locate E2E export. Run Step 2 --finish, or pass --epub /path/to/book.epub")
    try:
        state = json.loads(DEFAULT_E2E_RESULT.read_text(encoding="utf8"))
    except (ValueError, OSError) as exc:
        raise CheckError("E2E result JSON is invalid") from exc
    saved = state.get("exportedFile")
    if not isinstance(saved, str) or not saved.endswith(".epub"):
        raise CheckError("E2E result has no exported EPUB filename")
    return (REPO_ROOT / saved).resolve()


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="EPUB 3 reader compatibility and EPUBCheck verification (read-only).")
    parser.add_argument("--epub", help="Path to exported EPUB; default uses Step 2 E2E JSON result")
    parser.add_argument("--original", default=str(DEFAULT_ORIGINAL), help="Original EPUB to compare against")
    parser.add_argument("--target-lang", default="fr", help="Expected OPF language (default: fr)")
    parser.add_argument("--report", default=str(DEFAULT_REPORT), help="Output JSON report path")
    parser.add_argument("--checklist", default=str(DEFAULT_CHECKLIST), help="Output manual reader checklist path")
    parser.add_argument("--structural-only", action="store_true", help="Skip EPUBCheck (partial diagnosis only; NOT release-ready)")
    parser.add_argument("--epubcheck-command", default="epubcheck", help="EPUBCheck executable on PATH")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    checks: list[dict] = []
    source = Path(args.original).expanduser().resolve()
    export = None
    epubcheck_results = {}
    try:
        export = locate_export(args)
        checks = check_export(source, export, args.target_lang)
    except (CheckError, OSError, zipfile.BadZipFile, ValueError) as exc:
        record(checks, "epub_structure", False, str(exc))
    if args.structural_only:
        epubcheck_results = {"status": "skipped", "details": "--structural-only selected. Not a complete validation."}
    else:
        for label, file in (("original", source), ("translated", export)):
            epubcheck_results[label] = run_epubcheck(file, args.epubcheck_command) if file and file.is_file() else {
                "status": "failed", "code": None, "details": f"Cannot validate missing {label} EPUB", "output": ""}
    structural_passed = bool(checks) and all(check["passed"] for check in checks)
    conformance_passed = not args.structural_only and all(v["status"] == "passed" for v in epubcheck_results.values())
    report = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "originalEpub": str(source), "translatedEpub": str(export) if export else None,
        "targetLanguage": args.target_lang,
        "structuralPassed": structural_passed,
        "epubcheck": epubcheck_results,
        "conformancePassed": conformance_passed,
        "automatedPassed": structural_passed and conformance_passed,
        "manualReaderStatus": "NOT_TESTED",
        "releaseReady": False,
        "checks": checks,
        "note": "Only an operator can confirm real reader rendering and literary quality. The tool does not mark the book release-ready.",
    }
    report_path = Path(args.report).expanduser().resolve()
    checklist_path = Path(args.checklist).expanduser().resolve()
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    checklist_path.parent.mkdir(parents=True, exist_ok=True)
    checklist_path.write_text(make_checklist(export or Path("(not found)"), report_path), encoding="utf8")
    print(f"\nEPUB reader compatibility — {len(checks)} structural checks")
    for check in checks:
        print(f" {'PASS' if check['passed'] else 'FAIL'} {check['id']}: {check['detail']}")
    if args.structural_only:
        print("PARTIAL: EPUBCheck deliberately skipped. This does not establish conformance.")
    else:
        for name, outcome in epubcheck_results.items():
            print(f" {'PASS' if outcome['status'] == 'passed' else 'FAIL'} EPUBCheck {name}: {outcome['details']}")
    print(f"Report: {report_path}")
    print(f"Manual checklist (NOT TESTED): {checklist_path}")
    if structural_passed and (conformance_passed or args.structural_only):
        print("PASS: structural comparison" + (" + EPUBCheck" if not args.structural_only else " only (partial)"))
        return 0
    print("FAIL: investigate the findings before proceeding to reader testing")
    return 1


if __name__ == "__main__":
    sys.exit(main())

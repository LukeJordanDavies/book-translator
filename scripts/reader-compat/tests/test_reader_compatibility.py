"""No backend, OpenAI requests, or EPUBCheck required for these tool self-tests."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / 'check_reader_compatibility.py'
SOURCE = HERE / 'fixtures/silver-vale-source.epub'
spec = importlib.util.spec_from_file_location('reader_compat', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def write_translated(path: Path, substitutions=None, drops=(), binary_overrides=None):
    substitutions = substitutions or {}
    binary_overrides = binary_overrides or {}
    with ZipFile(SOURCE) as original, ZipFile(path, 'w') as output:
        for item in original.infolist():
            if item.filename in drops:
                continue
            data = original.read(item.filename)
            if item.filename.endswith('.opf'):
                data = data.replace(b'<dc:language>en</dc:language>', b'<dc:language>fr</dc:language>')
            if item.filename.endswith('.xhtml'):
                data = data.replace(b'xml:lang="en" lang="en"', b'xml:lang="fr" lang="fr"')
            if item.filename.endswith('/Text/ch1.xhtml'):
                data = data.replace(b'Mira kept exactly three silver coins in her pocket.', mod.MANUAL_CORRECTION.encode('utf8'))
            if item.filename in substitutions:
                old, new = substitutions[item.filename]
                assert old in data, (item.filename, old)
                data = data.replace(old, new)
            if item.filename in binary_overrides:
                data = binary_overrides[item.filename]
            output.writestr(item.filename, data, compress_type=ZIP_STORED if item.filename == 'mimetype' else ZIP_DEFLATED)


class ReaderCompatibilityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)
        self.export = self.dir / 'translated.epub'
        write_translated(self.export)

    def report(self):
        return mod.check_export(SOURCE, self.export, 'fr')

    def assert_check(self, key, expected):
        item = next(x for x in self.report() if x['id'] == key)
        self.assertEqual(item['passed'], expected, item)

    def mutate(self, file, old, new):
        write_translated(self.export, {file: (old.encode('utf8'), new.encode('utf8'))})

    def command(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), '--epub', str(self.export),
                               '--original', str(SOURCE), '--report', str(self.dir / 'report.json'),
                               '--checklist', str(self.dir / 'checklist.md'), *args],
                              text=True, capture_output=True)

    def test_01_valid_translation_has_twelve_passed_structure_checks(self):
        checks = self.report()
        self.assertEqual(len(checks), 12)
        self.assertTrue(all(c['passed'] for c in checks), checks)

    def test_02_valid_export_id(self):
        self.assert_check('publication_identifier', True)

    def test_03_correct_french_language(self):
        self.assert_check('metadata_language', True)

    def test_04_spine_preserved(self):
        self.assert_check('spine', True)

    def test_05_nav_preserved(self):
        self.assert_check('navigation', True)

    def test_06_manual_correction_visible(self):
        self.assert_check('manual_correction', True)

    def test_07_image_unchanged(self):
        self.assert_check('image_bytes', True)

    def test_08_wrong_target_language_detected(self):
        self.assertFalse(next(c['passed'] for c in mod.check_export(SOURCE, self.export, 'de') if c['id'] == 'metadata_language'))

    def test_09_changed_identifier_detected(self):
        self.mutate('OEBPS/content.opf', 'urn:uuid:02f30d82-8bba-4eab-9b75-c76b1438e2e0', 'urn:uuid:BAD')
        self.assert_check('publication_identifier', False)

    def test_10_changed_spine_order_detected(self):
        self.mutate('OEBPS/content.opf', '<itemref idref="chapter1"/><itemref idref="chapter2"/>',
                    '<itemref idref="chapter2"/><itemref idref="chapter1"/>')
        self.assert_check('spine', False)

    def test_11_changed_navigation_destination_detected(self):
        self.mutate('OEBPS/nav.xhtml', 'href="Text/ch2.xhtml"', 'href="Text/ch1.xhtml"')
        self.assert_check('navigation', False)

    def test_12_broken_navigation_destination_detected(self):
        self.mutate('OEBPS/nav.xhtml', 'href="Text/ch2.xhtml"', 'href="Text/missing.xhtml"')
        self.assert_check('navigation', False)

    def test_13_missing_manual_correction_detected(self):
        self.mutate('OEBPS/Text/ch1.xhtml', mod.MANUAL_CORRECTION, 'Mira counted some coins.')
        self.assert_check('manual_correction', False)

    def test_14_missing_image_detected(self):
        write_translated(self.export, drops={'OEBPS/Images/bridge.png'})
        with self.assertRaises(mod.CheckError):
            self.report()

    def test_15_changed_image_bytes_detected(self):
        write_translated(self.export, binary_overrides={'OEBPS/Images/bridge.png': b'fake-image'})
        self.assert_check('image_bytes', False)

    def test_16_missing_emphasis_detected(self):
        self.mutate('OEBPS/Text/ch1.xhtml', '<em>"Keep this map safe."</em>', '"Keep this map safe."')
        self.assert_check('xhtml_content', False)

    def test_17_missing_caption_detected(self):
        self.mutate('OEBPS/Text/ch1.xhtml', '<figcaption id="bridge-caption">The old bridge stood beyond the silver river.</figcaption>',
                    '<p id="bridge-caption">The old bridge stood beyond the silver river.</p>')
        self.assert_check('xhtml_content', False)

    def test_18_footnote_marker_missing_detected(self):
        self.mutate('OEBPS/Text/ch2.xhtml', 'epub:type="noteref"', 'epub:type="other"')
        self.assert_check('xhtml_content', False)

    def test_19_broken_footnote_fragment_detected(self):
        self.mutate('OEBPS/Text/ch2.xhtml', 'href="#bridge-note"', 'href="#missing-note"')
        self.assert_check('xhtml_content', False)

    def test_20_dropped_image_alt_detected(self):
        self.mutate('OEBPS/Text/ch1.xhtml', 'alt="A stone bridge over the river at dawn."', 'alt=""')
        self.assert_check('xhtml_content', False)

    def test_21_translated_alt_is_allowed(self):
        self.mutate('OEBPS/Text/ch1.xhtml', 'alt="A stone bridge over the river at dawn."', 'alt="Un pont de pierre au petit matin."')
        self.assert_check('xhtml_content', True)

    def test_22_metadata_timestamp_missing_detected(self):
        self.mutate('OEBPS/content.opf', 'property="dcterms:modified"', 'property="wrong:modified"')
        self.assert_check('modified_metadata', False)

    def test_23_manifest_destination_changed_detected(self):
        self.mutate('OEBPS/content.opf', 'id="chapter2" href="Text/ch2.xhtml"', 'id="chapter2" href="Text/ch1.xhtml"')
        self.assert_check('manifest', False)

    def test_24_bad_xml_reported_cleanly(self):
        self.mutate('OEBPS/Text/ch1.xhtml', '</body></html>', '</body>')
        self.assert_check('xhtml_content', False)

    def test_25_reject_unsafe_member_links(self):
        with self.assertRaises(mod.CheckError):
            mod.safe_target('OEBPS/nav.xhtml', '../../secret.xhtml')

    def test_26_detect_wrong_source_or_target(self):
        with self.assertRaises(mod.CheckError):
            mod.check_export(self.dir / 'absent.epub', self.export)

    def test_27_missing_epubcheck_command_fails(self):
        result = mod.run_epubcheck(self.export, 'surely-not-installed-epubcheck-command-xyz')
        self.assertEqual(result['status'], 'failed')

    def test_28_epubcheck_success_stub(self):
        fake = self.dir / 'epubcheck-ok'
        fake.write_text('#!/bin/sh\necho "mock EPUBCheck passed"\nexit 0\n')
        fake.chmod(0o755)
        result = mod.run_epubcheck(self.export, str(fake))
        self.assertEqual(result['status'], 'passed')

    def test_29_epubcheck_failure_stub(self):
        fake = self.dir / 'epubcheck-fail'
        fake.write_text('#!/bin/sh\necho "mock EPUBCheck found error"\nexit 1\n')
        fake.chmod(0o755)
        result = mod.run_epubcheck(self.export, str(fake))
        self.assertEqual(result['status'], 'failed')

    def test_30_cli_structural_only_is_partial_not_release_ready(self):
        run = self.command('--structural-only')
        self.assertEqual(run.returncode, 0, run.stderr + run.stdout)
        report = json.loads((self.dir / 'report.json').read_text())
        self.assertTrue(report['structuralPassed'])
        self.assertFalse(report['conformancePassed'])
        self.assertFalse(report['releaseReady'])
        self.assertEqual(report['manualReaderStatus'], 'NOT_TESTED')
        self.assertIn('PARTIAL', run.stdout)

    def test_31_cli_without_epubcheck_fails(self):
        run = self.command('--epubcheck-command', 'definitely-not-a-command-xx')
        self.assertEqual(run.returncode, 1)
        report = json.loads((self.dir / 'report.json').read_text())
        self.assertFalse(report['automatedPassed'])

    def test_32_cli_with_mock_epubcheck_success_has_reader_not_tested(self):
        fake = self.dir / 'epubcheck-ok'
        fake.write_text('#!/bin/sh\nexit 0\n')
        fake.chmod(0o755)
        run = self.command('--epubcheck-command', str(fake))
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        report = json.loads((self.dir / 'report.json').read_text())
        self.assertTrue(report['automatedPassed'])
        self.assertFalse(report['releaseReady'])

    def test_33_manual_checklist_lists_three_readers(self):
        markdown = mod.make_checklist(self.export, self.dir / 'report.json')
        for reader in ('Apple Books', 'Thorium Reader', 'calibre'):
            self.assertIn(reader, markdown)
        self.assertIn('NOT_TESTED', markdown.upper() if 'not tested' in markdown.lower() else markdown)

    def test_34_cli_failure_still_generates_report(self):
        self.mutate('OEBPS/Text/ch1.xhtml', mod.MANUAL_CORRECTION, 'Bad edit.')
        run = self.command('--structural-only')
        self.assertEqual(run.returncode, 1)
        report = json.loads((self.dir / 'report.json').read_text())
        self.assertFalse(report['structuralPassed'])
        self.assertTrue((self.dir / 'checklist.md').exists())

    def test_35_closing_tag_malformed_is_error(self):
        self.mutate('OEBPS/Text/ch2.xhtml', '</aside>', '</asiiiide>')
        self.assert_check('xhtml_content', False)

    def test_37_mismatched_xhtml_language_detected(self):
        self.mutate('OEBPS/Text/ch2.xhtml', 'xml:lang="fr" lang="fr"', 'xml:lang="en" lang="en"')
        self.assert_check('xhtml_language', False)

    def test_36_manifest_missing_media_reference_rejected(self):
        self.mutate('OEBPS/content.opf', 'href="Images/bridge.png"', 'href="Images/not-found.png"')
        with self.assertRaises(mod.CheckError):
            self.report()


if __name__ == '__main__':
    unittest.main()

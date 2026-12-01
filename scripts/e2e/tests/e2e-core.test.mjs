import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  SETTINGS, FIXTURE_NAME, FIXTURE_TITLE, PACKAGE_IDENTIFIER, ORIGINAL_CORRECTION,
  MANUAL_CORRECTION, requireLoopbackUrl, parseArgs, positiveId, sha256, queryString,
  assertImportedBook, assertNotReady, assessProgress, assertReady, chosenCorrectionBlock,
  correctedParts, assertProtected, checkGlossaryUse, decodeXmlEntities, verifyEpubContents,
} from '../e2e-core.mjs';

const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures', FIXTURE_NAME);
const fixture = readFileSync(fixturePath);
const xml = name => execFileSync('unzip',['-p', fixturePath,name]).toString('utf8');
const block = { id:'p-coins', databaseId:7, text: ORIGINAL_CORRECTION };
const book = { title:FIXTURE_TITLE, chapters:[
  {id:'ch1',blocks:[{id:'h1',databaseId:1,text:'Chapter One'},{id:'p1',databaseId:2,text:'Mira stood'},{id:'p2',databaseId:3,text:'Rowan whispered'},block]},
  {id:'ch2',blocks:[{id:'h2',databaseId:8,text:'Chapter Two'},{id:'p3',databaseId:9,text:'At dawn'}]},
]};
const goodEpub = {
  opf: `<dc:language>fr</dc:language>${PACKAGE_IDENTIFIER}`,
  nav: 'Text/ch1.xhtml Text/ch2.xhtml',
  chapter1: `<p>${MANUAL_CORRECTION}</p><em>salut</em><img src="../Images/bridge.png"/>`,
  chapter2: '<a href="#bridge-note">1</a><aside id="bridge-note"></aside>',
  originalImage: Buffer.from('png bytes'),
  translatedImage: Buffer.from('png bytes'),
};

test('allows the intended IPv4 loopback origin',()=>assert.equal(requireLoopbackUrl('http://127.0.0.1:3001'),'http://127.0.0.1:3001'));
test('allows localhost loopback',()=>assert.equal(requireLoopbackUrl('http://localhost:3001'),'http://localhost:3001'));
test('rejects remote hostname',()=>assert.throws(()=>requireLoopbackUrl('https://example.com'),/loopback/));
test('rejects non-http URLs',()=>assert.throws(()=>requireLoopbackUrl('file:///tmp/api'),/loopback/));
test('rejects paths in base URL',()=>assert.throws(()=>requireLoopbackUrl('http://localhost:3001/api'),/loopback/));
test('prevents passing two write modes simultaneously',()=>assert.throws(()=>parseArgs(['--prepare','--finish']),/exactly one/));
test('rejects unknown CLI arguments',()=>assert.throws(()=>parseArgs(['--delete-all']),/Unknown/));
test('parses status command with local base URL',()=>assert.equal(parseArgs(['--status','--base-url','http://localhost:3001']).mode,'--status'));
test('defaults to help, never automatic upload',()=>assert.equal(parseArgs([]).mode,'--help'));
test('positive IDs exclude zero, floats and numeric strings',()=>{ assert.equal(positiveId(1),true); for(const n of [0,-1,1.2,'1',null,Infinity]) assert.equal(positiveId(n),false); });
test('consistent SHA-256 digest for fixture bytes',()=>assert.match(sha256(fixture),/^[a-f0-9]{64}$/));
test('settings query specifies all three dimensions',()=>assert.equal(queryString(), 'targetLanguage=French&style=literary&contextMode=previous'));
test('fixture has valid two-chapter import shape',()=>assert.equal(assertImportedBook(book).length,6));
test('rejects wrong imported book title',()=>assert.throws(()=>assertImportedBook({...book,title:'Other'}),/expected/));
test('rejects wrong number of chapters',()=>assert.throws(()=>assertImportedBook({...book,chapters:[book.chapters[0]]}),/expected/));
test('accepts incomplete progress without marking it complete',()=>assert.deepEqual(assessProgress({totalBlocks:9,translatedBlocks:4,finished:false}),{total:9,completed:4,missing:5,complete:false}));
test('accepts truly complete progress',()=>assert.equal(assessProgress({totalBlocks:9,translatedBlocks:9,finished:true}).complete,true));
test('does not infer completion solely from 100 percent counts',()=>assert.equal(assessProgress({totalBlocks:9,translatedBlocks:9,finished:false}).complete,false));
test('rejects malformed or impossible progress',()=>assert.throws(()=>assessProgress({totalBlocks:2,translatedBlocks:3,finished:true}),/malformed/));
test('requires newly imported book to block export',()=>{assert.doesNotThrow(()=>assertNotReady({ready:false}));assert.throws(()=>assertNotReady({ready:true}),/blocked/);});
test('requires export readiness from quality gate',()=>{assert.doesNotThrow(()=>assertReady({canProceed:true,missingBlocks:0}));assert.throws(()=>assertReady({canProceed:false,missingBlocks:0}),/not ready/);});
test('finds the reserved plain-text manual correction paragraph',()=>assert.deepEqual(chosenCorrectionBlock(book).databaseId,7));
test('manual edit keeps a valid optimistic-lock version',()=>assert.deepEqual(correctedParts({version:'a'.repeat(64),parts:[{index:0,text:'Old'}]}),[{index:0,text:MANUAL_CORRECTION}]));
test('rejects editing formatted multi-node text in the simple scripted flow',()=>assert.throws(()=>correctedParts({version:'a'.repeat(64),parts:[{index:0,text:'A'},{index:1,text:'B'}]}),/one editable/));
test('rejects stale or missing edit tokens',()=>assert.throws(()=>correctedParts({version:'oops',parts:[{index:0,text:'A'}]}),/one editable/));
test('protected and exportable block passes after manual correction',()=>assert.doesNotThrow(()=>assertProtected({blocks:[{blockId:7,isManualEdit:true,exportable:true}]},7)));
test('unprotected or incomplete block fails protection check',()=>assert.throws(()=>assertProtected({blocks:[{blockId:7,isManualEdit:false,exportable:true}]},7),/not protected/));
test('decodes numeric hexadecimal and named XML entities',()=>assert.equal(decodeXmlEntities('pi&#xe8;ces d&apos;argent &amp; or'),"pièces d'argent & or"));
test('accepts the expected translated EPUB structural invariants',()=>assert.deepEqual(verifyEpubContents(goodEpub),[]));
test('detects missing manually corrected wording',()=>assert.match(verifyEpubContents({...goodEpub,chapter1:'<em>Bonjour</em><img src="Images/bridge.png"/>'}).join(' '),/manual correction/));
test('detects changed image bytes',()=>assert.match(verifyEpubContents({...goodEpub,translatedImage:Buffer.from('changed')}).join(' '),/PNG changed/));
test('detects lost notes and navigation',()=>assert.equal(verifyEpubContents({...goodEpub,nav:'bad',chapter2:'bad'}).length,2));
test('source test EPUB begins with a stored mimetype',()=>{assert.equal(fixture.subarray(0,4).toString('hex'),'504b0304'); assert.equal(xml('mimetype'),'application/epub+zip');});

test('source EPUB keeps the epub namespace declaration on the chapter root, not translatable elements', () => {
  const chapter = xml('OEBPS/Text/ch2.xhtml');
  assert.match(chapter, /<html\b[^>]*xmlns:epub="http:\/\/www\.idpf\.org\/2007\/ops"/);
  assert.match(chapter, /<a\b[^>]*epub:type="noteref"/);
  assert.match(chapter, /<aside\b[^>]*epub:type="footnote"/);
  assert.doesNotMatch(chapter, /<(?:a|aside)\b[^>]*xmlns:epub=/);
});

test('source test EPUB has both chapters and glossary phrase',()=>{assert.match(xml('OEBPS/Text/ch1.xhtml'),/Silver Vale/);assert.match(xml('OEBPS/Text/ch2.xhtml'),/Silver Vale/);});
test('source test EPUB contains a coverable image resource',()=>assert.ok(execFileSync('unzip',['-p',fixturePath,'OEBPS/Images/bridge.png']).length > 100));
test('source test EPUB has an OPF language, navigation and stable identifier',()=>{assert.match(xml('OEBPS/content.opf'),/<dc:language>en<\/dc:language>/);assert.ok(xml('OEBPS/content.opf').includes(PACKAGE_IDENTIFIER));assert.match(xml('OEBPS/nav.xhtml'),/Text\/ch2.xhtml/);});

test('glossary check accepts accented preferred place name',()=>{const b={chapters:[{id:'c',blocks:[{databaseId:2,text:'Look at The Silver Vale'}]}]}; assert.deepEqual(checkGlossaryUse(b,{c:[{blockId:2,translatedText:'Regarde le Val Argenté'}]}),{total:1,matches:1,missingBlockIds:[]});});
test('glossary check reports unmatched passages without failing structural export',()=>{const b={chapters:[{id:'c',blocks:[{databaseId:2,text:'Look at The Silver Vale'}]}]}; assert.deepEqual(checkGlossaryUse(b,{c:[{blockId:2,translatedText:'Regarde la vallée.'}]}).missingBlockIds,[2]);});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, copyFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SETTINGS, MANUAL_CORRECTION, ORIGINAL_CORRECTION, FIXTURE_NAME, FIXTURE_TITLE } from '../e2e-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

function fixtureBook() {
  return {
    id: 41,
    filename: FIXTURE_NAME,
    title: FIXTURE_TITLE,
    chapters: [
      {id:'chapter-one', blocks:[
        {databaseId:1,text:'Chapter One: The Map'},
        {databaseId:2,text:'Mira stood beside the river'},
        {databaseId:3,text:'Rowan whispered'},
        {databaseId:7,text:ORIGINAL_CORRECTION},
      ]},
      {id:'chapter-two',blocks:[
        {databaseId:8,text:'Chapter Two: The Crossing'},
        {databaseId:9,text:'At dawn Mira entered'},
      ]},
    ],
  };
}

async function launchChild(script, args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[script,...args],{stdio:['ignore','pipe','pipe']});
    let output='';
    child.stdout.on('data', b=>output+=b.toString());
    child.stderr.on('data', b=>output+=b.toString());
    child.on('error',reject);
    child.on('close',code=>resolve({code,output}));
  });
}

test('real CLI: prepare, status, finish against simulated local API with no OpenAI calls', {timeout:30000}, async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'epub-e2e-smoke-'));
  const target=path.join(dir,'scripts','e2e');
  await mkdir(path.join(target,'fixtures'),{recursive:true});
  await copyFile(path.join(here,'..','run-e2e.mjs'),path.join(target,'run-e2e.mjs'));
  await copyFile(path.join(here,'..','e2e-core.mjs'),path.join(target,'e2e-core.mjs'));
  await copyFile(path.join(here,'..','fixtures',FIXTURE_NAME),path.join(target,'fixtures',FIXTURE_NAME));
  const exported=await readFile(path.join(here,'mock-translated.epub'));
  let translated=false;
  let protectedEdit=false;
  const requests=[];
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url, 'http://localhost');
    const route=`${req.method} ${url.pathname}`;
    requests.push(route);
    const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj));};
    // Upload body is deliberately ignored: the mocked route returns the known fixture.
    if (route==='GET /api/health') return send(200,{status:'ok'});
    if (route==='POST /api/books/upload') return send(200,{bookId:41});
    if (route==='GET /api/books/41') return send(200,fixtureBook());
    if (route==='POST /api/books/41/glossary') return send(200,{entry:{id:1}});
    if (route==='GET /api/translation-jobs/by-book/41') return send(200,{job:translated?{status:'completed'}:null,progress:{totalBlocks:6,translatedBlocks:translated?6:0,finished:translated}});
    if (route==='POST /api/exports/validate') return send(200,{ready:false});
    if (route==='GET /api/manual-review/chapter/41/chapter-one') return send(200,{blocks:[{blockId:7,isManualEdit:protectedEdit,exportable:true}]});
    if (route==='GET /api/manual-review/book/41') return send(200,{translationComplete:true,manuallyCorrected:protectedEdit?1:0});
    if (route==='GET /api/manual-translations/7') return send(200,{version:'a'.repeat(64),parts:[{index:0,text:'Old translation'}]});
    if (route==='PUT /api/manual-translations/7') {protectedEdit=true;return send(200,{translatedText:MANUAL_CORRECTION});}
    if (route==='GET /api/translations/chapter/41/chapter-one') return send(200,{translations:[{blockId:2,translatedText:'Mira regardait le Val Argenté.'}]});
    if (route==='GET /api/translations/chapter/41/chapter-two') return send(200,{translations:[]});
    if (route==='GET /api/export-readiness/41') return send(200,{canProceed:true,missingBlocks:0,status:'ready'});
    if (route==='POST /api/exports/download') {res.writeHead(200,{'Content-Type':'application/epub+zip'});return res.end(exported);}
    return send(404,{error:`Unexpected request: ${route}`});
  });
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url=`http://127.0.0.1:${server.address().port}`;
    const script=path.join(target,'run-e2e.mjs');
    const prepare=await launchChild(script,['--prepare','--base-url',url]);
    assert.equal(prepare.code,0,prepare.output);
    assert.match(prepare.output,/Glossary entry saved/);
    const state=JSON.parse(await readFile(path.join(dir,'release-reports','e2e-translation-state.json'),'utf8'));
    assert.equal(state.bookId,41);
    const incomplete=await launchChild(script,['--finish','--base-url',url]);
    assert.equal(incomplete.code,1,'finish must reject incomplete jobs');
    assert.ok(!requests.includes('PUT /api/manual-translations/7'));
    translated=true;
    const status=await launchChild(script,['--status','--base-url',url]);
    assert.equal(status.code,0,status.output);
    assert.match(status.output,/"complete": true/);
    const finish=await launchChild(script,['--finish','--base-url',url]);
    assert.equal(finish.code,0,finish.output);
    assert.match(finish.output,/PASS: Full translation/);
    const report=JSON.parse(await readFile(path.join(dir,'release-reports','e2e-translation-result.json'),'utf8'));
    assert.equal(report.manualCorrectionProtected,true);
    assert.deepEqual(report.problems,[]);
    assert.ok(requests.includes('PUT /api/manual-translations/7'));
    assert.ok(!requests.includes('POST /api/translation-jobs'));
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  }
});

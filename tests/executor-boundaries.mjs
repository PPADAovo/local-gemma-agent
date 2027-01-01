import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {selectedProjectRoot,checkedExternalPath,createFolderGrant,revokeFolderGrant,assertFolderAccess,pageText,canAutoNote,assertWebControl,turnOutcome,registerAttachment,readAttachmentPrefix} from '../executor-safety.mjs';
async function temporary(fn){const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemma-executor-test-'));try{return await fn(root);}finally{assert.equal(path.dirname(root),os.tmpdir().replace(/[\\/]$/,''));await fs.rm(root,{recursive:true,force:true});}}
test('selected project supplies the actual canonical execution root',()=>temporary(async root=>{const selected=path.join(root,'selected');await fs.mkdir(selected);assert.equal(await selectedProjectRoot(path.join(root,'default'),selected),await fs.realpath(selected));await assert.rejects(selectedProjectRoot(root,path.join(root,'missing')));}));
test('explicit project outside home is allowed but linked targets and hardlinks are rejected',()=>temporary(async root=>{const home=path.join(root,'home'),project=path.join(root,'project'),outside=path.join(root,'outside');await Promise.all([home,project,outside].map(p=>fs.mkdir(p)));assert.equal(checkedExternalPath(path.join(project,'new.txt'),{home,projectRoot:project}),path.join(project,'new.txt'));const jump=path.join(home,'jump');await fs.symlink(outside,jump,process.platform==='win32'?'junction':'dir');assert.throws(()=>checkedExternalPath(path.join(jump,'x'),{home,projectRoot:project}),/연결/);const a=path.join(home,'a'),b=path.join(home,'b');await fs.writeFile(a,'x');await fs.link(a,b);assert.throws(()=>checkedExternalPath(b,{home,projectRoot:project}),/연결/);}));
test('trusted recovery metadata cannot be used as a generic file target',()=>temporary(async home=>{const protectedRoot=path.join(home,'app','복구기록','실행취소');await fs.mkdir(protectedRoot,{recursive:true});assert.throws(()=>checkedExternalPath(path.join(protectedRoot,'fake.json'),{home,projectRoot:home,protectedRoots:[protectedRoot]}),/복구|보호/);}));

test('folder grants reject the home, drive root, and protected folders', () => temporary(async home => {
  const credentials = path.join(home, '.ssh');
  const recovery = path.join(home, 'recovery');
  await Promise.all([credentials, recovery].map(folder => fs.mkdir(folder)));
  for (const target of [home, path.parse(home).root, credentials, recovery]) {
    assert.throws(() => createFolderGrant({
      taskId: 'task-a', folders: [{path: target, permission: 'read'}], home, protectedRoots: [recovery]
    }), /홈 전체|드라이브 루트|보안상|보호 경로/);
  }
}));

test('a read grant allows opening only the approved file for its own task', () => temporary(async home => {
  const approved = path.join(home, 'work');
  const outside = path.join(home, 'work-other');
  await Promise.all([approved, outside].map(folder => fs.mkdir(folder)));
  const insideFile = path.join(approved, 'inside.txt');
  const outsideFile = path.join(outside, 'outside.txt');
  await Promise.all([fs.writeFile(insideFile, 'inside'), fs.writeFile(outsideFile, 'outside')]);
  const folderGrant = createFolderGrant({
    taskId: 'task-a', folders: [{path: approved, permission: 'read'}], home
  });
  const access = {home, projectRoot: home, folderGrant, taskId: 'task-a', operation: 'read'};
  const readApproved = async (file, options = access) => fs.readFile(checkedExternalPath(file, options), 'utf8');
  assert.equal(await readApproved(insideFile), 'inside');
  await assert.rejects(readApproved(outsideFile), /승인한 폴더 범위/);
  assert.throws(() => checkedExternalPath(insideFile, {...access, operation: 'write'}), /권한/);
  await assert.rejects(readApproved(insideFile, {...access, taskId: 'task-b'}), /이 작업의 폴더 승인/);
  await assert.rejects(readApproved(insideFile, {...access, folderGrant: undefined}), /이 작업의 폴더 승인/);
  await assert.rejects(readApproved(insideFile, {...access, protectedRoots: [approved]}), /보호 경로/);
  revokeFolderGrant(folderGrant);
  await assert.rejects(readApproved(insideFile), /이 작업의 폴더 승인/);
}));

test('an attachment and a new output can be approved as individual files',()=>temporary(async home=>{
  const dir=path.join(home,'work');
  await fs.mkdir(dir);
  const input=path.join(dir,'input.txt'),output=path.join(dir,'output.txt');
  await fs.writeFile(input,'input');
  const taskId='individual-files';
  const folderGrant=createFolderGrant({taskId,home,folders:[
    {path:input,kind:'file',permission:'read'},
    {path:output,kind:'file',permission:'write',allowMissing:true,readable:false},
  ]});
  const access={folderGrant,taskId,operation:'read'};
  assert.equal(assertFolderAccess(input,access),await fs.realpath(input));
  assert.throws(()=>assertFolderAccess(input,{...access,operation:'write'}),/권한/);
  assert.throws(()=>assertFolderAccess(dir,access),/범위/);
  assert.throws(()=>assertFolderAccess(output,access),/권한/);
  assert.equal(assertFolderAccess(output,{...access,operation:'write'}),path.join(await fs.realpath(dir),'output.txt'));
}));

test('new paths are checked against the nearest existing real directory on each access', () => temporary(async home => {
  const approved = path.join(home, 'work');
  const outside = path.join(home, 'outside');
  await Promise.all([approved, outside].map(folder => fs.mkdir(folder)));
  const folderGrant = createFolderGrant({
    taskId: 'task-a', folders: [{path: approved, permission: 'write'}], home
  });
  const access = {home, folderGrant, taskId: 'task-a', operation: 'write'};
  const jump = path.join(approved, 'jump');
  const newFile = path.join(jump, 'subfolder', 'new.txt');
  assert.equal(assertFolderAccess(newFile, access), path.join(await fs.realpath(approved), 'jump', 'subfolder', 'new.txt'));
  await fs.symlink(outside, jump, process.platform === 'win32' ? 'junction' : 'dir');
  await fs.writeFile(path.join(outside, 'existing.txt'), 'outside');
  assert.throws(() => checkedExternalPath(newFile, access), /승인한 폴더 범위/);
  assert.throws(() => checkedExternalPath(path.join(jump, 'existing.txt'), {...access, operation: 'read'}), /승인한 폴더 범위/);
}));

test('Office text pagination reports total, next and EOF and rejects invalid offsets',()=>{const data='a'.repeat(6500);const first=JSON.parse(pageText(data,0));assert.equal(first.total,6500);assert.equal(first.next,6000);assert.equal(first.content.length,6000);assert.equal(JSON.parse(pageText(data,6000)).next,null);assert.equal(JSON.parse(pageText(data,7000)).content,'');assert.throws(()=>pageText(data,-1));assert.throws(()=>pageText(data,'1e3'));});
test('auto memory disabled prevents automatic notes and web off prevents URL opening',()=>{assert.equal(canAutoNote({autoMemory:false}),false);for(const settings of [{webEnabled:false},{webMode:'off'},{computerUse:false},{disabledApps:['chrome']}])assert.throws(()=>assertWebControl(settings));});
test('saved assistant state retains actual events and trusted undo manifest',()=>{const result={complete:false,events:[{tool:'read',path:'x',ok:true}],undoManifest:'trusted.json'};assert.deepEqual(turnOutcome(result).events,result.events);assert.equal(turnOutcome(result).undoManifest,'trusted.json');});
test('all generated files can be attached by canonical or project-relative path',()=>temporary(async root=>{const file=path.join(root,'sheet.xlsx');await fs.writeFile(file,'fixture');const map=new Map();registerAttachment(map,file,root);assert.equal(map.get('sheet.xlsx'),file);assert.equal(map.get(file),file);}));
test('large text attachment preview reads a bounded prefix',()=>temporary(async root=>{const file=path.join(root,'large.txt');await fs.writeFile(file,'a'.repeat(200000));const text=await readAttachmentPrefix(file,1024);assert.equal(text.length,1024);}));

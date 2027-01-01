import test from 'node:test';
import assert from 'node:assert/strict';
import {mustAskFileChange,describeFileChange,isDeleteCommand,describeDeleteCommand} from '../file-approval.mjs';
import {TaskApproval} from '../task-approval.mjs';

test('deleting asks in confirm mode, and in auto mode unless the file was made in this task; full access deletes (backed up) without asking',()=>{
  for(const createdThisTask of [true,false]){
    assert.equal(mustAskFileChange({kind:'delete',permission:'confirm',existed:true,createdThisTask}),true);
    assert.equal(mustAskFileChange({kind:'delete',permission:'auto',existed:true,createdThisTask}),!createdThisTask);
    assert.equal(mustAskFileChange({kind:'delete',permission:'full',existed:true,createdThisTask}),false);
  }
});

test('the permission table: recording asks only in confirm mode; irreversible command deletion always asks',async()=>{
  const {needsApproval}=await import('../permission-policy.mjs');
  assert.deepEqual(['confirm','auto','full'].map(m=>needsApproval('screen-record',m)),[true,false,false]);
  assert.deepEqual(['confirm','auto','full'].map(m=>needsApproval('command-delete',m)),[true,true,true]);
  assert.deepEqual(['confirm','auto','full'].map(m=>needsApproval('publish',m)),[true,true,false]);
  assert.equal(needsApproval('unknown-kind','full'),true);
});

test('a checked folder approval skips ordinary file confirmation without changing deletion policy',()=>{
  const context={permission:'confirm',existed:true,createdThisTask:false,scopeApproved:true};
  for(const kind of ['read','write','edit'])assert.equal(mustAskFileChange({...context,kind}),false);
  assert.equal(mustAskFileChange({...context,kind:'delete'}),true);
  assert.equal(mustAskFileChange({...context,kind:'write',scopeApproved:false}),true);
});

test('changing a file that already existed asks unless full permission; new results do not',()=>{
  assert.equal(mustAskFileChange({kind:'edit',permission:'auto',existed:true,createdThisTask:false}),true);
  assert.equal(mustAskFileChange({kind:'write',permission:'auto',existed:true,createdThisTask:false}),true);
  assert.equal(mustAskFileChange({kind:'rename',permission:'auto',existed:true,createdThisTask:false}),true);
  assert.equal(mustAskFileChange({kind:'edit',permission:'full',existed:true,createdThisTask:false}),false);
  assert.equal(mustAskFileChange({kind:'edit',permission:'auto',existed:true,createdThisTask:true}),false);
  assert.equal(mustAskFileChange({kind:'write',permission:'auto',existed:false,createdThisTask:false}),false);
  assert.equal(mustAskFileChange({kind:'write',permission:'confirm',existed:false,createdThisTask:false}),true);
});

test('the card names the exact file, its size, and what changes',()=>{
  const stat={size:2048,mtime:new Date('2026-11-11T09:08:53Z')};
  const del=describeFileChange({kind:'delete',full:'C:\\w\\작업공간\\치이카와달력.html',stat});
  assert.match(del,/삭제할 파일: 치이카와달력\.html/);
  assert.match(del,/위치: C:\\w\\작업공간/);
  assert.match(del,/2\.0KB/);
  assert.match(del,/원래 있던 파일/);
  assert.match(del,/이 파일 하나만/);
  const edit=describeFileChange({kind:'edit',full:'C:\\w\\a.js',stat,action:{old:'let x=1;',new:'let x=2;'}});
  assert.match(edit,/- let x=1;/);
  assert.match(edit,/\+ let x=2;/);
  const over=describeFileChange({kind:'write',full:'C:\\w\\a.txt',stat,action:{text:'새 내용'}});
  assert.match(over,/덮어쓸 파일/);
});

test('delete commands are recognized and explained as not undoable',()=>{
  assert.ok(isDeleteCommand("Remove-Item 'C:\\w\\*' -Recurse"));
  assert.ok(isDeleteCommand('del a.txt'));
  assert.ok(!isDeleteCommand('Get-ChildItem C:\\w'));
  const text=describeDeleteCommand("Remove-Item 'C:\\w\\*' -Recurse");
  assert.match(text,/되돌릴 수 없/);
  assert.match(text,/한꺼번에/);
});

test('a strict (delete) approval never rides on an earlier similar approval',async()=>{
  const ledger=new TaskApproval();let asked=0;
  const ask=async()=>{asked++;return true;};
  await ledger.authorize({request:'r',description:'삭제: a.txt',action:{tool:'delete',path:'a.txt'},strict:true},ask,async()=>true);
  await ledger.authorize({request:'r',description:'삭제: b.txt',action:{tool:'delete',path:'b.txt'},strict:true},ask,async()=>true);
  assert.equal(asked,2);
});

// 2026-12-29 회의실 140: 모두 승인인데 덮어쓰기·삭제 카드 넉 장이 떠서 두 시간 넘게 멈췄습니다.
import * as fileApproval from '../file-approval.mjs';
import fsRoom from 'node:fs/promises';
test('a full-approval room finds what a command overwrites, or says it cannot tell',()=>{
  const env={APPDATA:'C:\\Users\\User\\AppData\\Roaming'},root='C:\\w',find=text=>fileApproval.overwriteTargets(text,{root,env});
  assert.deepEqual(find("$py=@'\nimport bpy\n'@; $f=\"$PWD\\t.py\"; [IO.File]::WriteAllText($f,$py); Start-Process 'C:\\b.exe'"),['C:\\w\\t.py']);
  assert.deepEqual(find("[System.IO.File]::WriteAllText((Join-Path $env:APPDATA 'x\\y.py'),$x)"),['C:\\Users\\User\\AppData\\Roaming\\x\\y.py']);
  assert.deepEqual(find("$W='C:\\q';[IO.File]::WriteAllText(\"$W\\m.py\",$x);[IO.File]::WriteAllLines(\"$W\\n.txt\",$z)"),['C:\\q\\m.py','C:\\q\\n.txt']);
  for(const text of ["foreach($f in $all){[IO.File]::WriteAllText($f,$x)}","$f='a';$f='b';[IO.File]::WriteAllText($f,$x)","cd C:\\z;[IO.File]::WriteAllText('a.txt',$x)","[IO.File]::WriteAllText($a.FullName,$x)","Write-Output 1"])assert.equal(find(text),null,text);
  assert.equal(fileApproval.systemPlace('C:\\Program Files\\Blender\\a.py'),true);
  assert.equal(fileApproval.systemPlace('C:\\work\\a.py'),false);
});
test('a full-approval room backs up overwrites, refuses deletes and never opens a card',async()=>{
  const source=await fsRoom.readFile(new URL('../agent.mjs',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('    let savedOver=[];'),source.indexOf('    async function describeApproval(action){'));
  assert.ok(body.includes('settleStrict'));
  const saved=[],settle=new Function('fileApproval','agentLog','progress','changes','root',body+'\nreturn settleStrict;')(fileApproval,()=>{},()=>{},{before:async file=>saved.push(file)},'C:\\w');
  assert.equal(await settle({tool:'run',text:"[IO.File]::WriteAllText('C:\\w\\a.py',$x); Start-Process 'C:\\b.exe'"}),true);
  assert.deepEqual(saved,['C:\\w\\a.py']);
  await assert.rejects(settle({tool:'run',text:"Remove-Item -Recurse 'C:\\w\\old'"}),/_정리대기/);
  await assert.rejects(settle({tool:'delete',path:'C:\\x\\a.txt',strict:true}),/_정리대기/);
  await assert.rejects(settle({tool:'run',text:'[IO.File]::WriteAllText($a.FullName,$x)'}),/write 도구/);
  await assert.rejects(settle({tool:'run',text:"[IO.File]::WriteAllText('C:\\Windows\\a.ini',$x)"}),/Windows나 프로그램/);
  assert.equal(saved.length,1);
  // 카드를 만드는 코드보다 먼저 정해져야 합니다.
  const confirm=source.slice(source.indexOf('    async function confirm(title,message'));
  assert.ok(confirm.indexOf('if(strict&&cardless())return settleStrict(action);')<confirm.indexOf('await askCard('));
});

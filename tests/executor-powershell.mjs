import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {powerShellCommand} from '../executor-safety.mjs';
const run=promisify(execFile);
const execute=command=>run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(powerShellCommand(command),'utf16le').toString('base64')],{windowsHide:true,timeout:10000});
test('PowerShell 5 fails on an earlier nonzero native command despite later output or native success',{skip:process.platform!=='win32'},async()=>{
 for(const command of ['cmd.exe /c exit 7; Write-Output "SHOULD_NOT_RUN"','cmd.exe /c exit 7; cmd.exe /c exit 0','function Invoke-Failure {cmd.exe /c exit 7}; Invoke-Failure; Write-Output "SHOULD_NOT_RUN"','$value = cmd.exe /c exit 7; Write-Output "SHOULD_NOT_RUN"','cmd.exe /c exit 7 | Out-Null; Write-Output "SHOULD_NOT_RUN"'])await assert.rejects(execute(command),error=>{assert.doesNotMatch(String(error.stdout),/SHOULD_NOT_RUN/);assert.match(String(error.stderr),/7/);return true;});
});
test('PowerShell instrumentation preserves successful pipelines, scriptblocks and handled exceptions',{skip:process.platform!=='win32'},async()=>{
 const cases=[['1,2,3 |\n ForEach-Object {$_ * 2}','2\r\n4\r\n6'],['function Sum {param($x) $x+2}; Sum 5','7'],['$x = $(1+2); Write-Output $x','3'],['try {throw "expected"} catch {Write-Output "handled"}','handled'],['cmd.exe /c exit 0; Write-Output "done"','done']];
 for(const [command,expected] of cases){const result=await execute(command);assert.equal(result.stdout.trim(),expected);}
});
test('an explicitly caught native failure does not poison later successful commands',{skip:process.platform!=='win32'},async()=>{
 const result=await execute('try { cmd.exe /c exit 7 } catch { Write-Output "handled" }; Write-Output "done"');assert.match(result.stdout,/handled/);assert.match(result.stdout,/done/);
});
test('PowerShell instrumentation preserves hashtable literals and nested collections',{skip:process.platform!=='win32'},async()=>{
 const result=await execute('$h=@{a=1;b=@{c=2}}; Write-Output ($h.a+$h.b.c)');assert.equal(result.stdout.trim(),'3');
});
test('errors the command explicitly ignores (-ErrorAction SilentlyContinue) are not reported as a failed command',{skip:process.platform!=='win32'},async()=>{
 for(const command of ['Get-ChildItem "C:\\__no_such_dir__\\sub" -Recurse -ErrorAction SilentlyContinue; Write-Output "after"','Write-Output "after"; Get-Item "C:\\__no_such_dir__" -ea 0']){
  const result=await execute(command);assert.match(result.stdout,/after/);
 }
 await assert.rejects(execute('Get-Item "C:\\__no_such_dir__"; Write-Output "SHOULD_NOT_RUN"'),error=>{assert.doesNotMatch(String(error.stdout),/SHOULD_NOT_RUN/);return true;});
 await assert.rejects(execute('cmd.exe /c exit 7 2>$null; Write-Output "SHOULD_NOT_RUN"'),error=>{assert.doesNotMatch(String(error.stdout),/SHOULD_NOT_RUN/);return true;});
});

test('Windows PowerShell keeps merged Python diagnostics and still stops on real failures',{skip:process.platform!=='win32'},async()=>{
 const python=`$p=(Get-Command python.exe).Source; & $p -c "import sys; print('INFO: ready', file=sys.stderr); print('result')`;
 const pipeline=' 2>&1 | ForEach-Object { "$_" }';
 const ok=await execute(python+'"'+pipeline+'; "after: $ErrorActionPreference"');
 assert.match(ok.stdout,/INFO: ready/);
 assert.match(ok.stdout,/result/);
 assert.match(ok.stdout,/after: Stop/);
 await assert.rejects(execute(python+'; sys.exit(9)"'+pipeline+'; "SHOULD_NOT_RUN"'),e=>{
   assert.match(e.stdout,/INFO: ready/);
   assert.match(e.stderr,/종료 코드 9/);
   assert.doesNotMatch(e.stdout,/SHOULD_NOT_RUN/);
   return true;
 });
 await assert.rejects(execute('Get-Item "C:\\__no_such_dir__" 2>&1 | Out-String; "SHOULD_NOT_RUN"'),e=>!e.stdout.includes('SHOULD_NOT_RUN'));
});

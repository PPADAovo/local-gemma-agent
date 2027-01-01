
# Windows PowerShell 5.1은 2>&1로 합친 네이티브 stderr도 Stop이면 프로그램 종료 전에 예외로 바꾼다.
# 파이프라인 첫 실행 파일만 자식 범위로 감싼다. 뒤 명령의 Stop과 문장 끝 종료 코드 검사는 그대로 둔다.
function Get-GemmaNativeEdits($ast){
  if($PSVersionTable.PSVersion.Major -ne 5){return}
  foreach($cmd in $ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst]},$true)){
    if($cmd.Redirections.Count -ne 1 -or $cmd.Redirections[0].Extent.Text -ne '2>&1'){continue}
    if($cmd.Parent -isnot [Management.Automation.Language.PipelineAst] -or $cmd.Parent.PipelineElements[0] -ne $cmd){continue}
    if($cmd.InvocationOperator -eq 'Dot' -or $cmd.Extent.Text -match '\$args\b|@args\b'){continue}
    $pattern='(?:^|[\\/])(?:blender|python(?:3(?:\.\d+)?)?|py)(?:\.exe)?$'
    $first=$cmd.CommandElements[0]
    if($first -is [Management.Automation.Language.StringConstantExpressionAst]){
      if($first.Value -notmatch $pattern){continue}
      $target="'"+$first.Value.Replace("'","''")+"'"
    }elseif($first -is [Management.Automation.Language.VariableExpressionAst] -and $first.Extent.Text -match '^\$\w+$'){
      $target=$first.Extent.Text
    }else{continue}
    $open='& { if('+ $target +' -is [string] -and '+ $target +' -match '''+$pattern+''' -and $ExecutionContext.InvokeCommand.GetCommand('+ $target +',[Management.Automation.CommandTypes]::All).CommandType -eq ''Application''){ $ErrorActionPreference=''Continue'' }; '
    @{At=$cmd.Extent.StartOffset;Kind=2;Far=-$cmd.Extent.EndOffset;Text=$open}
    @{At=$cmd.Extent.EndOffset;Kind=0;Far=-$cmd.Extent.StartOffset;Text=' }'}
  }
}

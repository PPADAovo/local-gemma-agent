// 회의실 AI(Codex, Claude, Gemini ACP)의 실행 로그를 드롭다운용 표준 항목으로 바꿉니다 (2026-12-29, 초안: 제미나이, 검토·수정: Claude).
// 외부 의존성 없이 명령 분류, PowerShell 앞머리 제거, 200KB 초과 절단, 비밀 마스킹을 처리합니다. 화면(RoomActivity)은 이 항목을 종류별 메뉴로 보여 줍니다.

const MAX_LINE = 200 * 1024;
const SECRET_RE = /password|api[_-]?key|token\s*[:=]|secret\s*[:=]|bearer |sk-[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}/i;
const PS_PREFIX_RE = /^(?:"[^"]*?(?:powershell|pwsh)(?:\.exe)?"|'[^']*?(?:powershell|pwsh)(?:\.exe)?'|\S*?(?:powershell|pwsh)(?:\.exe)?)\s+(?:-[a-z]+\s+(?:[^-\s"']\S*\s+)?)*-(?:command|c)\s+/i;
// 파일로 볼 확장자. "System.Text.UTF8Encoding" 같은 코드 토막을 파일로 오인하지 않게 목록으로 제한합니다(Claude 수정).
const FILE_RE = /[^\s"'`()\[\]{}=:,;/\\<>|*?$]+\.(?:mjs|js|cjs|ts|tsx|jsx|cs|xaml|ps1|psm1|cmd|bat|json|jsonl|html|htm|css|py|md|txt|csv|tsv|xml|yml|yaml|toml|ini|cfg|csproj|sln|sh|sql|svg|png|jpg|jpeg|gif|webp|pdf|docx|xlsx|pptx|zip|log)(?![\w.])/gi;

const KIND_LABELS = [
  ['think', '생각'],
  ['say', '멘트'],
  ['run', '명령'],
  ['test', '시험'],
  ['read', '읽기'],
  ['edit', '고침'],
  ['search', '검색'],
  ['web', '웹'],
  ['todo', '할 일'],
  ['warn', '경고'],
];

// 문자열 길이 제한
function cut(str, max) {
  if (typeof str !== 'string') return '';
  const clean = str.trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

// 200KB 초과 줄은 aggregated_output 앞까지만 잘라 파싱
function safeParse(line) {
  if (typeof line !== 'string' || !line.trim()) return null;
  const src = line;
  if (src.length > MAX_LINE) {
    const idx = src.indexOf(',"aggregated_output"');
    if (idx > 0) {
      const head = src.slice(0, idx);
      for (const tail of ['}}', '}']) {
        try { return JSON.parse(head + tail); } catch {}
      }
    }
    return null;
  }
  try { return JSON.parse(src); } catch { return null; }
}

// 경로에서 파일명만 추출
function baseName(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  const parts = p.trim().replace(/^["']|["']$/g, '').split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

// 중복 제거 후 최대 5개 파일명 반환
function pickFiles(list) {
  const out = [];
  for (const raw of list) {
    const name = baseName(raw);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= 5) break;
  }
  return out;
}

// 명령 문자열에서 파일명 힌트 추출
function filesFromCmd(cmd) {
  if (typeof cmd !== 'string') return [];
  return pickFiles(cmd.match(FILE_RE) || []);
}

// PowerShell 실행 경로와 -Command 앞머리 제거
function stripPsPrefix(cmd) {
  if (typeof cmd !== 'string') return '';
  let s = cmd.trim().replace(PS_PREFIX_RE, '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

// 명령어 문자열로 작업 종류 판별
function classifyCmd(cmd) {
  if (/(?:^|\s)(?:node(?:\.exe)?\s+--test|npm(?:\.cmd)?\s+(?:test|run\s+test))(?:\s|$)/i.test(cmd)) return 'test';
  if (/\b(?:rg|grep|Select-String|findstr|Get-ChildItem|gci|ls|dir|tree|find)\b/i.test(cmd)) return 'search';
  if (/\b(?:Get-Content|gc|cat|type|sed|head|tail|more)\b/i.test(cmd)) return 'read';
  return 'run';
}

// 명령어용 쉬운 한 줄 제목 생성
function cmdTitle(kind, cmd, files) {
  const f = files[0];
  if (kind === 'read') return cut(f ? `${f} 읽기` : `읽기 · ${cmd}`, 60);
  if (kind === 'search') return cut(f ? `${f}에서 찾기` : `찾기 · ${cmd}`, 60);
  if (kind === 'test') return cut(`시험 실행 · ${cmd}`, 60);
  return cut(f ? `${f} 관련 명령` : `명령 · ${cmd}`, 60);
}

// 표준 항목 생성 및 비밀 마스킹 적용
function makeItem(raw) {
  const item = {
    id: String(raw.id || ''),
    phase: raw.phase === 'start' ? 'start' : 'end',
    kind: typeof raw.kind === 'string' ? raw.kind : 'run',
    title: cut(raw.title || '', 60),
    detail: cut(raw.detail || '', 300),
    output: raw.phase === 'start' ? '' : cut(raw.output || '', 300),
    text: cut(raw.text || '', 1500),
    files: pickFiles(raw.files || []),
    failed: Boolean(raw.failed),
  };
  if (SECRET_RE.test(item.detail) || SECRET_RE.test(item.output) || SECRET_RE.test(item.text)) {
    const mask = '(비밀이 섞여 생략)';
    if (item.detail) item.detail = mask;
    if (item.output) item.output = mask;
    if (item.text) item.text = mask;
    if (SECRET_RE.test(item.title)) item.title = mask;
  }
  return item;
}

// 1. Codex (codex exec --json) 한 줄 파싱
export function codexDetail(line) {
  const obj = safeParse(line);
  if (!obj || !obj.item || !/^item\.(started|updated|completed)$/.test(obj.type || '')) return null;

  const it = obj.item;
  const phase = obj.type === 'item.started' ? 'start' : 'end';
  const id = it.id || '';

  if (it.type === 'agent_message') {
    const first = String(it.text || '').split('\n')[0];
    return makeItem({ id, phase: 'end', kind: 'say', title: first || '중간 멘트', text: it.text });
  }
  if (it.type === 'reasoning') {
    const first = String(it.text || '').replace(/\*\*/g, '').split('\n')[0];
    return makeItem({ id, phase: 'end', kind: 'think', title: first || '생각', text: it.text });
  }
  if (it.type === 'command_execution') {
    const cmd = stripPsPrefix(it.command || '');
    const kind = classifyCmd(cmd);
    const files = filesFromCmd(cmd);
    const failed = it.status === 'failed' || (typeof it.exit_code === 'number' && it.exit_code > 0);
    return makeItem({
      id, phase, kind,
      title: cmdTitle(kind, cmd, files),
      detail: cmd,
      output: it.aggregated_output || '',
      files, failed,
    });
  }
  if (it.type === 'error') {
    const msg = it.message || '오류 발생';
    return makeItem({ id, phase: 'end', kind: 'warn', title: `경고 · ${msg}`, detail: msg, failed: true });
  }
  if (it.type === 'file_change') {
    const changes = Array.isArray(it.changes) ? it.changes : [];
    const files = pickFiles(changes.map(c => c && c.path));
    const title = files.length > 1 ? `${files[0]} 외 ${files.length - 1}개 고침` : `${files[0] || '파일'} 고침`;
    const detail = changes.map(c => `${(c && c.kind) || 'update'}: ${baseName(c && c.path)}`).join(', ');
    return makeItem({ id, phase, kind: 'edit', title, detail, files, failed: it.status === 'failed' });
  }
  if (it.type === 'web_search') {
    const q = it.query || '';
    return makeItem({ id, phase, kind: 'web', title: `'${q}' 검색`, detail: q });
  }
  if (it.type === 'todo_list') {
    const list = Array.isArray(it.items) ? it.items : [];
    const done = list.filter(x => x && x.completed).length;
    const detail = list.map(x => `${x && x.completed ? '[완료]' : '[진행]'} ${(x && x.text) || ''}`).join('\n');
    return makeItem({ id, phase, kind: 'todo', title: `할 일 ${done}/${list.length}`, detail });
  }
  return null;
}

// 2. Claude Code (stream-json) 한 줄 파싱
export function claudeDetails(line) {
  const obj = safeParse(line);
  if (!obj || !obj.message || !Array.isArray(obj.message.content)) return [];

  const out = [];
  for (const b of obj.message.content) {
    if (!b || typeof b !== 'object') continue;

    if (obj.type === 'assistant') {
      if (b.type === 'thinking') {
        // Claude CLI는 생각 본문을 비워서 줄 때가 있습니다. 내용이 없으면 메뉴에 넣지 않습니다(단계 집계는 room-steps.mjs가 따로 합니다).
        if (!String(b.thinking || '').trim()) continue;
        const first = String(b.thinking || '').split('\n')[0];
        out.push(makeItem({ phase: 'end', kind: 'think', title: first || '생각', text: b.thinking }));
      } else if (b.type === 'text') {
        const first = String(b.text || '').split('\n')[0];
        out.push(makeItem({ phase: 'end', kind: 'say', title: first || '중간 멘트', text: b.text }));
      } else if (b.type === 'tool_use') {
        const inp = b.input || {};
        const name = b.name || '';
        if (name === 'Bash') {
          const cmd = stripPsPrefix(inp.command || '');
          const kind = classifyCmd(cmd);
          const files = filesFromCmd(cmd);
          out.push(makeItem({ id: b.id, phase: 'start', kind, title: cmdTitle(kind, cmd, files), detail: cmd, files }));
        } else if (name === 'Read') {
          const files = pickFiles([inp.file_path, inp.path]);
          out.push(makeItem({ id: b.id, phase: 'start', kind: 'read', title: `${files[0] || '파일'} 읽기`, detail: inp.file_path || inp.path || '', files }));
        } else if (name === 'Edit' || name === 'Write') {
          const files = pickFiles([inp.file_path, inp.path]);
          out.push(makeItem({ id: b.id, phase: 'start', kind: 'edit', title: `${files[0] || '파일'} 고침`, detail: inp.file_path || inp.path || '', files }));
        } else if (name === 'Grep' || name === 'Glob') {
          const q = inp.pattern || inp.path || '';
          out.push(makeItem({ id: b.id, phase: 'start', kind: 'search', title: `'${q}' 찾기`, detail: q }));
        } else if (name === 'WebSearch' || name === 'WebFetch') {
          const q = inp.query || inp.url || '';
          out.push(makeItem({ id: b.id, phase: 'start', kind: 'web', title: `'${q}' 웹 조회`, detail: q }));
        }
      }
    } else if (obj.type === 'user' && b.type === 'tool_result') {
      const text = typeof b.content === 'string'
        ? b.content
        : Array.isArray(b.content) ? b.content.map(c => (c && c.text) || '').join('\n') : '';
      const failed = Boolean(b.is_error);
      // 종류는 비워 둡니다. 화면이 같은 id의 시작 항목에 결과를 붙입니다.
      out.push(makeItem({
        id: b.tool_use_id, phase: 'end',
        kind: failed ? 'warn' : '',
        title: failed ? '도구 실행 실패' : '도구 실행 결과',
        output: text, failed,
      }));
    }
  }
  return out;
}

// 3. Gemini CLI (ACP session/update) 파싱
export function acpDetail(update) {
  const u = typeof update === 'string' ? safeParse(update) : update;
  if (!u || typeof u !== 'object') return null;

  if (u.sessionUpdate === 'agent_thought_chunk') {
    const txt = (u.content && u.content.text) || '';
    if (!txt) return null;
    return makeItem({ phase: 'end', kind: 'think', title: txt.split('\n')[0] || '생각', text: txt });
  }
  if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
    const inp = u.rawInput || {};
    const cmd = stripPsPrefix(inp.command || '');
    const phase = u.status === 'completed' || u.status === 'failed' ? 'end' : 'start';
    const failed = u.status === 'failed';
    const files = pickFiles([
      ...(Array.isArray(u.locations) ? u.locations.map(l => l && l.path) : []),
      inp.file && inp.file.path, inp.file_path, inp.path, ...filesFromCmd(cmd),
    ]);
    const kindMap = { read: 'read', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', think: 'think', fetch: 'web' };
    // 끝 알림에는 종류가 빠질 수 있습니다. 그때는 비워 두고 화면이 시작 항목과 짝을 맞춥니다.
    const kind = u.kind === 'execute' ? classifyCmd(cmd) : u.kind ? (kindMap[u.kind] || 'run') : '';
    const output = Array.isArray(u.content)
      ? u.content.map(c => (c && c.content && c.content.text) || (c && c.text) || '').filter(Boolean).join('\n')
      : '';
    const detail = cmd || inp.query || (inp.file && inp.file.path) || inp.file_path || inp.path || '';
    const title = u.title || (kind === 'edit' && files[0] ? `${files[0]} 고침` : kind ? cmdTitle(kind, detail, files) : '');
    return makeItem({ id: u.toolCallId, phase, kind, title, detail, output, files, failed });
  }
  return null;
}

// 4. 항목 배열의 종류별 개수 요약 한 줄 생성
export function detailSummary(items) {
  if (!Array.isArray(items) || !items.length) return '';
  const counts = Object.create(null);
  for (const it of items) {
    if (it && it.kind) counts[it.kind] = (counts[it.kind] || 0) + 1;
  }
  return KIND_LABELS
    .filter(([k]) => counts[k] > 0)
    .map(([k, label]) => `${label} ${counts[k]}`)
    .join(' · ');
}

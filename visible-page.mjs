// 사용자가 "이 창에서 / 이 탭에서 / 지금 보고 있는 페이지"처럼 화면에 떠 있는 웹 페이지를 가리킬 때,
// 그 페이지의 주소를 화면 읽기(look) 결과에서 찾아 작업 창(탭 그룹)에서 다시 열 수 있게 돕는 순수 함수들 (2026-12-13).
// 배경: "이 창에서 답 선택하고 다음 버튼 눌러…" 요청에 '브라우저·페이지' 같은 낱말이 없어 브라우저 도구가 열리지 않았고,
// 에이전트가 화면 조작(ui_steps·focus)으로 사용자 화면을 건드리다 실패했습니다. 코드 초안: 제미나이(Neon), 검토·수정: Claude.
const BROWSER_PROCESSES = new Set([
  'chrome', 'msedge', 'whale', 'brave', 'firefox',
  'opera', 'vivaldi', 'arc', 'chromium', 'waterfox', 'librewolf', 'zen'
]);

const VISIBLE_PAGE_RE = new RegExp(
  '(?<![가-힣])(?:' +
    '(?:이|현재|지금(?:\\s*(?:보고\\s*있는|열려\\s*있는|떠\\s*있는|열린|뜬|보이는))?|방금\\s*(?:연|열린|본|띄운)|앞에\\s*(?:떠\\s*있는|열려\\s*있는|있는))' +
    '\\s*(?:웹\\s*페이지|브라우저|페이지|사이트|화면|탭|창)' +
    '(?=$|[\\s,.!?:;)\'"\\]]|에서|에|을|를|은|는|이|가|의|으로|로|도|만|안|속)' +
  '|여기(?:에서|서)(?=$|[\\s,.!?:;)\'"\\]])' +
  ')'
);

export function refersToVisiblePage(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  return VISIBLE_PAGE_RE.test(text);
}

export function isBrowserFrame(frame) {
  const proc = String(frame?.window?.process || '')
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '');
  return BROWSER_PROCESSES.has(proc);
}

function isIpv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function isPrivateOrLocalHost(host) {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
  if (!isIpv4(h)) return false;
  const [a, b] = h.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isValidHost(host) {
  const h = host.toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || isIpv4(h) || (h.startsWith('[') && h.endsWith(']'))) return true;
  if (h.startsWith('.') || h.endsWith('.') || h.includes('..')) return false;
  const labels = h.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) return false;
  return labels.every(l => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}

function normalizeUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > 2000 || /\s/.test(s)) return '';

  let candidate = s;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?:\/\/|[^0-9])/.test(s)) return '';
    const hostPart = s.split(/[/?#]/, 1)[0].replace(/:\d+$/, '');
    const scheme = isPrivateOrLocalHost(hostPart) ? 'http://' : 'https://';
    candidate = scheme + s;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  if (!isValidHost(parsed.hostname)) return '';
  if (parsed.href.length > 2000) return '';
  return parsed.href;
}

export function pageAddressFromFrame(frame) {
  if (!frame || typeof frame !== 'object') return '';
  const browser = isBrowserFrame(frame);

  const editUrls = [];
  if (Array.isArray(frame.elements)) {
    for (const el of frame.elements) {
      if (el?.type === 'Edit') {
        const u = normalizeUrl(el.name);
        if (u) editUrls.push(u);
      }
    }
  }

  if (!browser) {
    if (!editUrls.length) return '';
    let best = editUrls[0];
    for (const u of editUrls) {
      if (u.startsWith(best) && u.length > best.length) best = u;
    }
    return best;
  }

  const otherUrls = [];
  for (const list of [frame.editorValues, frame.texts]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const u = normalizeUrl(item);
      if (u) otherUrls.push(u);
    }
  }

  const all = [...editUrls, ...otherUrls];
  if (!all.length) return '';

  let best = editUrls[0] || otherUrls[0];
  for (const u of all) {
    if (u.startsWith(best) && u.length > best.length) best = u;
  }
  return best;
}

export function visiblePageNote({ title = '', url = '' } = {}) {
  const safeTitle = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120) || '(제목 없음)';
  const safeUrl = String(url || '').trim();
  const check = '페이지를 연 직후 browser_read 결과로 같은 페이지인지, 로그인 만료·중복 접속·잘못된 강좌모듈 오류가 없는지 확인하세요. 새 작업 창에서 오류 페이지가 뜨면 새 창에서 헤매지 말고 enable_tools("desktop")로 화면 조작 도구를 열어 원래 브라우저 창을 직접 조작하세요.';
  const hands = '새 작업 창이 정상 페이지로 열리면 사용자가 보고 있는 창은 건드리지 마세요(look·click·focus·ui_steps 사용 금지).';

  if (safeUrl) {
    return [
      `(앱 안내) 사용자가 지금 보고 있는 브라우저 페이지: "${safeTitle}" 주소: ${safeUrl}`,
      '이 페이지에서 하라는 일은 browser_open으로 위 주소를 별도 작업 창(탭 그룹)에 다시 열어 browser_read·browser_click·browser_type으로 진행하세요.',
      hands,
      check
    ].join('\n');
  }

  return [
    `(앱 안내) 사용자가 지금 보고 있는 브라우저 페이지: "${safeTitle}" (주소창에서 주소를 읽지 못함)`,
    '첨부 그림의 주소창에서 주소를 읽거나 user_action(type:"input")으로 주소를 물어 확인한 뒤, browser_open으로 별도 작업 창(탭 그룹)에 열어 browser_read·browser_click·browser_type으로 진행하세요.',
    hands,
    check
  ].join('\n');
}

// ── 이어하기·다시 요청 (2026-12-13, 초안: 제미나이) ──
// "다시", "계속", [다시 생각하기]의 "중단된 직전 작업을 이어서…"처럼 앞 작업을 이어 하라는 요청에는 "이 창" 같은 말이 없습니다.
// 그래서 앞 대화에서 원래 요청을 찾아, 그 요청이 화면에 떠 있는 페이지를 가리켰는지로 판단합니다.
const HTTP_URL_RE = /https?:\/\//i;
const ATTACHMENT_TAIL_RE = /\r?\n+📎\s*첨부:[\s\S]*$/;
const PREV_REQUEST_RE = /(?:^|[\s\n])이전\s*요청\s*:\s*([\s\S]+)$/;
const APP_RESUME_RE = /^중단된\s*직전\s*작업을\s*이어서/;
const SHORT_RESUME_RE = /^(?:(?:하던\s*(?:거|것|일|작업)(?:을|를)?|방금\s*(?:하던\s*)?(?:거|것|일|작업)(?:을|를)?|직전\s*(?:작업(?:을|를)?|거|것))\s*)?(?:다시(?:\s*시도)?|계속|이어서|마저|재시도|한\s*번\s*더)(?:\s*(?:계속|이어서|마저|시도|진행|실행))?(?:\s*(?:해(?:\s*줘|\s*주세요|\s*봐|\s*봐줘|\s*보라)?|하(?:세요|자)|주(?:세요|라)|진행(?:해(?:\s*줘|\s*주세요)?|하세요)?|부탁(?:해|해요|합니다)?))?[.!?~…\s]*$/;

function stripAttachmentTail(text) {
  if (typeof text !== 'string') return '';
  return text.replace(ATTACHMENT_TAIL_RE, '').trim();
}

function unwrapPrevRequest(text) {
  const m = PREV_REQUEST_RE.exec(text);
  return m ? m[1].trim() : '';
}

export function isResumeLike(text) {
  const s = stripAttachmentTail(text);
  if (!s) return false;
  if (APP_RESUME_RE.test(s)) return true;
  if (PREV_REQUEST_RE.test(s)) return true;
  if (s.length > 25) return false;
  return SHORT_RESUME_RE.test(s);
}

export function visiblePageRequest(plain, recent = []) {
  const cleaned = stripAttachmentTail(plain);
  if (!cleaned || HTTP_URL_RE.test(cleaned)) return false;

  const embedded = unwrapPrevRequest(cleaned);
  if (embedded) {
    if (HTTP_URL_RE.test(embedded)) return false;
    if (refersToVisiblePage(embedded)) return true;
    if (!isResumeLike(embedded)) return false;
  }

  if (refersToVisiblePage(cleaned)) return true;
  if (!isResumeLike(cleaned) || !Array.isArray(recent)) return false;

  let checked = 0;
  for (let i = recent.length - 1; i >= 0 && checked < 6; i--) {
    const msg = recent[i];
    if (!msg || msg.role !== 'user' || msg.untrusted || typeof msg.content !== 'string') continue;
    checked++;

    const raw = stripAttachmentTail(msg.content);
    const candidate = unwrapPrevRequest(raw) || raw;
    if (!candidate || isResumeLike(candidate)) continue;
    return !HTTP_URL_RE.test(candidate) && refersToVisiblePage(candidate);
  }

  return false;
}

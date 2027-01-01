// 정확한 계산: 원주율·e·제곱근 자릿수와 큰 수 계산을 기억이 아니라 실제로 계산합니다.

function piDigits(n) { // Machin 공식: pi = 16 atan(1/5) - 4 atan(1/239)
  const guard = 10n, scale = 10n ** (BigInt(n) + guard);
  const atanInv = x => { let sum = 0n, term = scale / x, k = 1n, sign = 1n; const x2 = x * x; while (term !== 0n) { sum += sign * (term / k); term /= x2; k += 2n; sign = -sign; } return sum; };
  return (16n * atanInv(5n) - 4n * atanInv(239n)) / 10n ** guard;
}
function eDigits(n) { const guard = 10n, scale = 10n ** (BigInt(n) + guard); let sum = 0n, term = scale, k = 1n; while (term !== 0n) { sum += term; term /= k; k++; } return sum / 10n ** guard; }
// 제곱근 (2026-12-03 다시 씀): 예전에는 ① sqrt 0 이 "Division by zero"로 죽었고 ② 숫자를 Number로 받아 2^53보다 큰 수는 값이 틀어졌습니다.
// 이제 처음부터 BigInt로 받고, 참값보다 크거나 같은 값에서 시작해 내려오는 정수 제곱근(뉴턴법)으로 구합니다. 결과는 반올림 없이 자른 값입니다.
function isqrt(N) { if (N < 2n) return N; let x = 1n << BigInt((N.toString(2).length + 1) >> 1); for (;;) { const y = (x + N / x) >> 1n; if (y >= x) return x; x = y; } }
function sqrtDigits(v, n) { return isqrt(BigInt(v) * 10n ** (2n * BigInt(n))); }
const fmt = (big, n) => { const s = big.toString().padStart(n + 1, '0'); return s.slice(0, s.length - n) + '.' + s.slice(s.length - n); };

// 안전한 수식 파서·평가기 (2026-12-03): vm 실행 대신 직접 토큰화·구문분석·평가하여
// BigInt 지수·시프트·asUintN 메모리 고갈(DoS), 복합 대입·증감, 정규식 리터럴, 객체·함수 반환을 근본 차단합니다.
const MAX_BIGINT_BITS = 350_000;
const MAX_EXPONENT = 999_999;
const MAX_DEPTH = 128;

const MATH_PROPS = new Set(Object.getOwnPropertyNames(Math));
const NUMBER_PROPS = new Set(['parseFloat', 'parseInt', 'isInteger', 'isFinite', 'isNaN', 'MAX_SAFE_INTEGER', 'MIN_SAFE_INTEGER', 'EPSILON']);
const BIGINT_PROPS = new Set(['asIntN', 'asUintN']);
const NUM_METHODS = new Set(['toFixed', 'toString', 'toPrecision', 'toExponential']);
const BIGINT_METHODS = new Set(['toString']);
const GLOBAL_FNS = { parseFloat, parseInt, isFinite, isNaN };
const NAMES = new Set(['Math', 'BigInt', 'Number', 'Infinity', 'NaN', 'true', 'false', ...NUM_METHODS, ...NUMBER_PROPS, ...BIGINT_PROPS, ...MATH_PROPS]);

const REF = Symbol('ref');
const FN = Symbol('fn');
const BAD_SYNTAX_MSG = '계산식에는 숫자·연산자·괄호·Math 함수만 쓸 수 있습니다(글자열·배열·대입·증감·함수 정의는 안 됩니다). 예: 2n**100n, (1234*5.5).toFixed(2), Math.sqrt(2)';

function bitLength(n) {
  const abs = n < 0n ? -n : n;
  return abs === 0n ? 0 : abs.toString(2).length;
}
function log2BigInt(abs) {
  const bits = abs.toString(2).length;
  if (bits <= 53) return Math.log2(Number(abs));
  const shift = BigInt(bits - 53);
  return Math.log2(Number(abs >> shift)) + (bits - 53);
}
function checkBigInt(n) {
  if (bitLength(n) > MAX_BIGINT_BITS) throw Error('계산식의 BigInt 결과가 너무 큽니다(' + MAX_BIGINT_BITS + '비트까지).');
  return n;
}
function powBigInt(a, b) {
  if (b < 0n) throw RangeError('BigInt 지수는 음수가 될 수 없습니다.');
  if (b === 0n) return 1n;
  if (a === 0n) return 0n;
  if (a === 1n) return 1n;
  if (a === -1n) return (b & 1n) === 0n ? 1n : -1n;
  if (b > BigInt(MAX_EXPONENT)) throw Error('거듭제곱의 지수가 너무 큽니다(6자리까지).');
  const absA = a < 0n ? -a : a;
  if (log2BigInt(absA) * Number(b) > MAX_BIGINT_BITS) throw Error('거듭제곱의 지수가 너무 큽니다(BigInt 크기 제한 초과).');
  return checkBigInt(a ** b);
}
function shiftLeftBigInt(a, b) {
  if (a === 0n) return 0n;
  if (b < 0n) return shiftRightBigInt(a, -b);
  if (b > BigInt(MAX_BIGINT_BITS) || BigInt(bitLength(a)) + b > BigInt(MAX_BIGINT_BITS)) {
    throw Error('계산식의 비트 시프트 크기가 너무 큽니다(BigInt 크기 제한 초과).');
  }
  return checkBigInt(a << b);
}
function shiftRightBigInt(a, b) {
  if (a === 0n) return 0n;
  if (b < 0n) return shiftLeftBigInt(a, -b);
  if (b >= BigInt(bitLength(a))) return a < 0n ? -1n : 0n;
  return a >> b;
}
function mulBigInt(a, b) {
  if (a === 0n || b === 0n) return 0n;
  if (bitLength(a) + bitLength(b) - 1 > MAX_BIGINT_BITS) throw Error('계산식의 BigInt 결과가 너무 큽니다(' + MAX_BIGINT_BITS + '비트까지).');
  return checkBigInt(a * b);
}
function safeAsWidth(fn, bits, value) {
  if (typeof bits === 'bigint') throw TypeError('BigInt 비트 크기는 일반 숫자로 입력해 주세요.');
  const w = Number(bits);
  if (!Number.isFinite(w) || w < 0 || Math.trunc(w) !== w) throw RangeError('비트 크기는 0 이상의 정수여야 합니다.');
  if (w > MAX_BIGINT_BITS) throw Error('계산식의 BigInt 비트 크기가 너무 큽니다(' + MAX_BIGINT_BITS + '비트까지).');
  if (typeof value !== 'bigint') throw TypeError('BigInt 값이 필요합니다.');
  return checkBigInt(fn(w, value));
}

const FORBIDDEN_OPS = ['>>>=', '<<=', '>>=', '**=', '&&=', '||=', '??=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--', '=>', '//', '/*'];
const MULTI_OPS = ['===', '!==', '>>>', '**', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||'];
const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '?', ':', '(', ')', ',', '.']);
const IDENT_START = /[A-Za-z_$\u0080-\uffff]/;
const WORD_CHAR = /[\w$\u0080-\uffff]/;

function tokenize(src) {
  const tokens = [];
  const badNames = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/["'`\[\]{};\\@#]/.test(ch)) throw Error(BAD_SYNTAX_MSG);

    for (const op of FORBIDDEN_OPS) {
      if (src.startsWith(op, i)) throw Error(BAD_SYNTAX_MSG);
    }
    let matched = false;
    for (const op of MULTI_OPS) {
      if (src.startsWith(op, i)) { tokens.push({ type: 'op', value: op }); i += op.length; matched = true; break; }
    }
    if (matched) continue;
    if (ch === '=') throw Error(BAD_SYNTAX_MSG);

    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      const m = src.slice(i).match(/^(?:0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*n?|0[bB][01](?:_?[01])*n?|0[oO][0-7](?:_?[0-7])*n?|\d(?:_?\d)*n(?![\w$\u0080-\uffff])|(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?)/);
      if (!m) throw Error('계산식의 숫자 표기가 올바르지 않습니다.');
      const raw = m[0];
      const nextCh = src[i + raw.length];
      if (nextCh && WORD_CHAR.test(nextCh)) throw Error('계산식의 숫자 표기가 올바르지 않습니다: ' + raw + nextCh);
      const clean = raw.replace(/_/g, '');
      const val = clean.endsWith('n') ? checkBigInt(BigInt(clean.slice(0, -1))) : Number(clean);
      tokens.push({ type: 'num', value: val });
      i += raw.length;
      continue;
    }

    if (SINGLE_OPS.has(ch)) { tokens.push({ type: 'op', value: ch }); i++; continue; }

    if (IDENT_START.test(ch)) {
      const m = src.slice(i).match(/^[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*/);
      const name = m[0];
      if (!NAMES.has(name)) badNames.push(name);
      tokens.push({ type: 'id', value: name });
      i += name.length;
      continue;
    }

    throw Error('계산식에 쓸 수 없는 문자가 있습니다: ' + ch);
  }
  if (badNames.length) {
    throw Error('계산식에 쓸 수 없는 이름입니다: ' + [...new Set(badNames)].slice(0, 5).join(', ') + '. 숫자·연산자·괄호·Math 함수만 쓸 수 있습니다.');
  }
  return tokens;
}

function staticLiteral(node) {
  if (node.type === 'num') return node.value;
  if (node.type === 'unary' && (node.op === '+' || node.op === '-')) {
    const v = staticLiteral(node.arg);
    if (v === null) return null;
    if (node.op === '+') return typeof v === 'bigint' ? v : +v;
    return typeof v === 'bigint' ? -v : -v;
  }
  return null;
}

function parseArithmetic(text) {
  const s = String(text ?? '').trim();
  if (!s) throw Error('계산식을 입력해 주세요.');
  if (s.length > 2000) throw Error('계산식이 너무 깁니다.');
  const tokens = tokenize(s);
  let pos = 0, depth = 0;
  const peekOp = (...ops) => tokens[pos]?.type === 'op' && ops.includes(tokens[pos].value);
  const eat = op => { if (peekOp(op)) { pos++; return true; } return false; };
  const next = () => tokens[pos++];

  function parsePrimary() {
    if (++depth > MAX_DEPTH) throw Error('계산식의 괄호 중첩이 너무 깊습니다.');
    try {
      const tok = tokens[pos];
      if (!tok) throw Error('계산식이 완전하지 않습니다.');
      if (tok.type === 'num') { pos++; return { type: 'num', value: tok.value }; }
      if (tok.type === 'id') { pos++; return { type: 'id', value: tok.value }; }
      if (eat('(')) {
        const expr = parseCond();
        if (!eat(')')) throw Error('계산식의 괄호가 닫히지 않았습니다.');
        return expr;
      }
      throw Error('계산식 문법이 올바르지 않습니다: ' + tok.value);
    } finally {
      depth--;
    }
  }
  function parsePostfix() {
    let node = parsePrimary();
    for (;;) {
      if (eat('.')) {
        const prop = tokens[pos];
        if (!prop || prop.type !== 'id') throw Error('계산식의 속성 이름이 올바르지 않습니다.');
        pos++;
        node = { type: 'member', object: node, prop: prop.value };
      } else if (eat('(')) {
        const args = [];
        if (!peekOp(')')) {
          do { args.push(parseCond()); } while (eat(','));
        }
        if (!eat(')')) throw Error('계산식의 괄호가 닫히지 않았습니다.');
        node = { type: 'call', callee: node, args };
      } else break;
    }
    return node;
  }
  function parsePower() {
    const left = parsePostfix();
    if (eat('**')) {
      const right = parseUnary();
      const exp = staticLiteral(right);
      if (exp !== null) {
        const absExp = typeof exp === 'bigint' ? (exp < 0n ? -exp : exp) : Math.abs(exp);
        if (absExp > (typeof exp === 'bigint' ? BigInt(MAX_EXPONENT) : MAX_EXPONENT)) {
          throw Error('거듭제곱의 지수가 너무 큽니다(6자리까지).');
        }
      }
      return { type: 'bin', op: '**', left, right };
    }
    return left;
  }
  function parseUnary() {
    if (peekOp('+', '-', '~', '!')) {
      const op = next().value;
      return { type: 'unary', op, arg: parseUnary() };
    }
    return parsePower();
  }
  function parseMul() {
    let node = parseUnary();
    while (peekOp('*', '/', '%')) node = { type: 'bin', op: next().value, left: node, right: parseUnary() };
    return node;
  }
  function parseAdd() {
    let node = parseMul();
    while (peekOp('+', '-')) node = { type: 'bin', op: next().value, left: node, right: parseMul() };
    return node;
  }
  function parseShift() {
    let node = parseAdd();
    while (peekOp('<<', '>>', '>>>')) {
      const op = next().value;
      const right = parseAdd();
      const sh = staticLiteral(right);
      if (typeof sh === 'bigint' && ((op === '<<' && sh > BigInt(MAX_BIGINT_BITS)) || (op === '>>' && sh < -BigInt(MAX_BIGINT_BITS)))) {
        throw Error('계산식의 비트 시프트 크기가 너무 큽니다(BigInt 크기 제한 초과).');
      }
      node = { type: 'bin', op, left: node, right };
    }
    return node;
  }
  function parseRel() {
    let node = parseShift();
    while (peekOp('<', '<=', '>', '>=')) node = { type: 'bin', op: next().value, left: node, right: parseShift() };
    return node;
  }
  function parseEq() {
    let node = parseRel();
    while (peekOp('==', '!=', '===', '!==')) node = { type: 'bin', op: next().value, left: node, right: parseRel() };
    return node;
  }
  function parseBitAnd() {
    let node = parseEq();
    while (eat('&')) node = { type: 'bin', op: '&', left: node, right: parseEq() };
    return node;
  }
  function parseBitXor() {
    let node = parseBitAnd();
    while (eat('^')) node = { type: 'bin', op: '^', left: node, right: parseBitAnd() };
    return node;
  }
  function parseBitOr() {
    let node = parseBitXor();
    while (eat('|')) node = { type: 'bin', op: '|', left: node, right: parseBitXor() };
    return node;
  }
  function parseLogAnd() {
    let node = parseBitOr();
    while (eat('&&')) node = { type: 'logic', op: '&&', left: node, right: parseBitOr() };
    return node;
  }
  function parseLogOr() {
    let node = parseLogAnd();
    while (eat('||')) node = { type: 'logic', op: '||', left: node, right: parseLogAnd() };
    return node;
  }
  function parseCond() {
    const test = parseLogOr();
    if (eat('?')) {
      const consequent = parseCond();
      if (!eat(':')) throw Error('계산식의 삼항 연산자에 : 이 빠졌습니다.');
      const alternate = parseCond();
      return { type: 'cond', test, consequent, alternate };
    }
    return test;
  }

  const ast = parseCond();
  if (pos !== tokens.length) throw Error('계산식 문법이 올바르지 않습니다: ' + tokens[pos].value);
  return ast;
}

function isPrimitiveValue(v) {
  const t = typeof v;
  return t === 'number' || t === 'bigint' || t === 'boolean' || t === 'string';
}
function assertValue(v) {
  if (!isPrimitiveValue(v)) throw Error('계산식의 결과가 숫자나 값이 아닙니다. 완전한 계산식을 입력해 주세요. 예: Math.sqrt(2)');
  return v;
}
function ensureNumOrBig(a, b) {
  const ta = typeof a, tb = typeof b;
  if ((ta !== 'number' && ta !== 'bigint' && ta !== 'boolean') || (tb !== 'number' && tb !== 'bigint' && tb !== 'boolean')) {
    throw Error('계산식에서 연산할 수 없는 값입니다.');
  }
  if (ta === 'bigint' || tb === 'bigint') {
    if (ta !== 'bigint' || tb !== 'bigint') throw TypeError('BigInt와 일반 숫자는 함께 연산할 수 없습니다.');
    return true;
  }
  return false;
}

function evaluate(node) {
  switch (node.type) {
    case 'num': return node.value;
    case 'id': {
      const n = node.value;
      if (n === 'Math' || n === 'Number' || n === 'BigInt') return { [REF]: n };
      if (n === 'Infinity') return Infinity;
      if (n === 'NaN') return NaN;
      if (n === 'true') return true;
      if (n === 'false') return false;
      if (Object.prototype.hasOwnProperty.call(GLOBAL_FNS, n)) return { [FN]: GLOBAL_FNS[n], thisArg: undefined };
      throw Error('계산식에 쓸 수 없는 이름입니다: ' + n + ' (예: Math.sqrt(2), (1.5).toFixed(2))');
    }
    case 'member': {
      const obj = evaluate(node.object);
      const prop = node.prop;
      if (obj && typeof obj === 'object' && obj[REF] === 'Math') {
        if (!MATH_PROPS.has(prop)) throw Error('계산식에서 사용할 수 없는 Math 속성입니다: ' + prop);
        const v = Math[prop];
        return typeof v === 'function' ? { [FN]: v, thisArg: Math } : v;
      }
      if (obj && typeof obj === 'object' && obj[REF] === 'Number') {
        if (!NUMBER_PROPS.has(prop)) throw Error('계산식에서 사용할 수 없는 Number 속성입니다: ' + prop);
        const v = Number[prop];
        return typeof v === 'function' ? { [FN]: v, thisArg: Number } : v;
      }
      if (obj && typeof obj === 'object' && obj[REF] === 'BigInt') {
        if (!BIGINT_PROPS.has(prop)) throw Error('계산식에서 사용할 수 없는 BigInt 속성입니다: ' + prop);
        const fn = prop === 'asUintN' ? (b, v) => safeAsWidth(BigInt.asUintN, b, v) : (b, v) => safeAsWidth(BigInt.asIntN, b, v);
        return { [FN]: fn, thisArg: undefined };
      }
      if (typeof obj === 'number') {
        if (!NUM_METHODS.has(prop)) throw Error('계산식에서 숫자에 쓸 수 없는 메서드입니다: ' + prop);
        return { [FN]: Number.prototype[prop], thisArg: obj };
      }
      if (typeof obj === 'bigint') {
        if (!BIGINT_METHODS.has(prop)) throw Error('계산식에서 BigInt에 쓸 수 없는 메서드입니다: ' + prop);
        return { [FN]: BigInt.prototype[prop], thisArg: obj };
      }
      throw Error('계산식에서 속성 접근을 할 수 없는 대상입니다.');
    }
    case 'call': {
      const callee = evaluate(node.callee);
      const args = node.args.map(arg => assertValue(evaluate(arg)));
      if (callee && typeof callee === 'object' && callee[REF] === 'Number') return args.length ? Number(args[0]) : 0;
      if (callee && typeof callee === 'object' && callee[REF] === 'BigInt') {
        if (!args.length) throw TypeError('BigInt에는 값이 필요합니다.');
        if (typeof args[0] === 'string' && args[0].length > 106_000) throw Error('계산식의 BigInt 입력이 너무 큽니다.');
        return checkBigInt(BigInt(args[0]));
      }
      if (callee && typeof callee === 'object' && typeof callee[FN] === 'function') {
        const out = callee[FN].apply(callee.thisArg, args);
        return typeof out === 'bigint' ? checkBigInt(out) : out;
      }
      throw Error('계산식에서 호출할 수 없는 대상입니다.');
    }
    case 'unary': {
      const v = evaluate(node.arg);
      if (node.op === '!') return !assertValue(v);
      if (typeof v !== 'number' && typeof v !== 'bigint' && typeof v !== 'boolean') throw Error('계산식에서 연산할 수 없는 값입니다.');
      if (node.op === '+') {
        if (typeof v === 'bigint') throw TypeError('BigInt에는 단항 +를 쓸 수 없습니다.');
        return +v;
      }
      if (node.op === '-') return typeof v === 'bigint' ? -v : -v;
      if (node.op === '~') return typeof v === 'bigint' ? ~v : ~v;
      throw Error('계산식에 쓸 수 없는 연산자입니다: ' + node.op);
    }
    case 'logic': {
      const l = assertValue(evaluate(node.left));
      if (node.op === '&&') return l ? assertValue(evaluate(node.right)) : l;
      return l ? l : assertValue(evaluate(node.right));
    }
    case 'cond': {
      const t = assertValue(evaluate(node.test));
      return t ? evaluate(node.consequent) : evaluate(node.alternate);
    }
    case 'bin': {
      const l = evaluate(node.left), r = evaluate(node.right), op = node.op;
      if (op === '==' || op === '!=' || op === '===' || op === '!==' || op === '<' || op === '<=' || op === '>' || op === '>=') {
        assertValue(l); assertValue(r);
        if (op === '==') return l == r;
        if (op === '!=') return l != r;
        if (op === '===') return l === r;
        if (op === '!==') return l !== r;
        if (op === '<') return l < r;
        if (op === '<=') return l <= r;
        if (op === '>') return l > r;
        return l >= r;
      }
      const big = ensureNumOrBig(l, r);
      if (big) {
        switch (op) {
          case '+': return checkBigInt(l + r);
          case '-': return checkBigInt(l - r);
          case '*': return mulBigInt(l, r);
          case '/': return l / r;
          case '%': return l % r;
          case '**': return powBigInt(l, r);
          case '<<': return shiftLeftBigInt(l, r);
          case '>>': return shiftRightBigInt(l, r);
          case '>>>': throw TypeError('BigInt에는 >>> 연산자를 쓸 수 없습니다.');
          case '&': return l & r;
          case '|': return l | r;
          case '^': return l ^ r;
        }
      }
      const a = Number(l), b = Number(r);
      switch (op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a % b;
        case '**': return a ** b;
        case '<<': return a << b;
        case '>>': return a >> b;
        case '>>>': return a >>> b;
        case '&': return a & b;
        case '|': return a | b;
        case '^': return a ^ b;
      }
      throw Error('계산식에 쓸 수 없는 연산자입니다: ' + op);
    }
  }
}

export function assertArithmetic(t) {
  parseArithmetic(t);
}

export function calc(text) {
  const t = String(text ?? '').trim();
  if (!t) throw Error('계산식을 입력해 주세요.');
  const m = t.match(/^(pi|π|원주율|e|자연상수|sqrt\s*(?:\(\s*(\d+)\s*\)|(\d+))|루트\s*(\d+))(?:\s*,\s*|\s+)(-?\d+)(?:\s*자리)?$/i);
  if (m) {
    const n = Number(m[5]); if (!Number.isSafeInteger(n) || n < 1 || n > 20000) throw Error('자릿수는 1~20,000 사이로 주세요.');
    const kind = m[1].toLowerCase();
    let value;
    if (/^(pi|π|원주율)$/.test(kind)) value = fmt(piDigits(n), n);
    else if (/^(e|자연상수)$/.test(kind)) value = fmt(eDigits(n), n);
    else { const digits = m[2] ?? m[3] ?? m[4]; if (digits.length > 1000) throw Error('제곱근을 구할 수가 너무 깁니다(1,000자리까지).'); value = fmt(sqrtDigits(digits, n), n); }
    return value + '\n(소수점 아래 ' + n + '자리, 실제로 계산한 값 · 반올림 없이 자름)';
  }
  const ast = parseArithmetic(t);
  const result = assertValue(evaluate(ast));
  return typeof result === 'bigint' ? result.toString() + ' (BigInt)' : String(result);
}

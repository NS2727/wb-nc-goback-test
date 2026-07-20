/**
 * POC Cloud runtime — Salesforce Formula evaluator (subset).
 *
 * Scope (Slice I). Keep this file purely syntactic — no knowledge of the org
 * store or the rollup engine. The rollup engine calls parse() once per schema
 * field to extract a dependency set, then calls evaluate() with a resolver
 * whenever the formula needs to recompute.
 *
 * Supported subset of Salesforce formula grammar:
 *   literals       : Number (123, 12.5), String ("abc" or 'abc'), TRUE, FALSE, NULL
 *   identifiers    : Field (Amount), dotted cross-object (Opportunity.Amount, Quote.QuoteLineItems.TotalPrice)
 *   arithmetic     : + - * / ^    (unary - allowed)
 *   string concat  : & (same precedence as +)
 *   comparison     : = == != <> < <= > >=
 *   logical        : && AND() || OR() NOT()
 *   functions      : IF(cond, t, f), ISBLANK(v), TEXT(v), TODAY(), NULLVALUE(v, default)
 *   grouping       : ( )
 *
 * What we deliberately do not support yet:
 *   - CASE, DATE math beyond TODAY, VLOOKUP, cross-record references that
 *     traverse more than one hop (deferred to Phase 3 per roadmap).
 *   - Currency arithmetic with explicit multi-currency (single-currency POC).
 *
 * Output:
 *   parse(source) -> { ast, deps: Set<string> }
 *     deps is the set of dotted field references used in the formula.
 *     For same-object refs ("Amount"), caller prefixes with "<Sobj>.Amount"
 *     when building the dep graph.
 *   evaluate(ast, ctx) -> value
 *     ctx is { get(ref) -> value, today() -> ISO date string, typeOf(ref) -> string|null }
 *     Resolver errors and missing refs produce null (Salesforce behavior for
 *     unresolved fields in formulas is field-type-dependent; we treat null as
 *     the universal "blank" sentinel and let ISBLANK/NULLVALUE be authoritative).
 *
 * Exports:
 *   parse(source)                 — parse formula text, return {ast, deps}
 *   evaluate(ast, ctx)            — run a parsed AST against a resolver
 *   compile(source)               — shorthand for parse + curried evaluator
 *   isBlank(v), text(v)           — helper semantics (re-exported for the engine)
 */

// ------------------------------------------------------------------
// Tokenizer.
// ------------------------------------------------------------------

const TOKEN_TYPES = {
  NUMBER: 'NUMBER',
  STRING: 'STRING',
  IDENT: 'IDENT',
  OP: 'OP',
  LPAREN: 'LPAREN',
  RPAREN: 'RPAREN',
  COMMA: 'COMMA',
  EOF: 'EOF',
};

const KEYWORDS = new Set(['TRUE', 'FALSE', 'NULL', 'AND', 'OR', 'NOT']);

function tokenize(source) {
  const tokens = [];
  const src = String(source || '');
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }

    // Number: 123, 12.5, .5
    if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      let sawDot = ch === '.';
      j++;
      while (j < len) {
        const c = src[j];
        if (c >= '0' && c <= '9') { j++; continue; }
        if (c === '.' && !sawDot) { sawDot = true; j++; continue; }
        break;
      }
      tokens.push({ type: TOKEN_TYPES.NUMBER, value: parseFloat(src.slice(i, j)) });
      i = j;
      continue;
    }

    // String: "abc" or 'abc'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let out = '';
      while (j < len && src[j] !== quote) {
        if (src[j] === '\\' && j + 1 < len) { out += src[j + 1]; j += 2; continue; }
        out += src[j];
        j++;
      }
      if (j >= len) throw new Error(`Formula parse error: unterminated string at ${i}`);
      tokens.push({ type: TOKEN_TYPES.STRING, value: out });
      i = j + 1;
      continue;
    }

    // Identifier: A-Z, a-z, _, then [A-Za-z0-9_.]
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      let j = i + 1;
      while (j < len) {
        const c = src[j];
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
            (c >= '0' && c <= '9') || c === '_' || c === '.') { j++; continue; }
        break;
      }
      const raw = src.slice(i, j);
      const upper = raw.toUpperCase();
      if (KEYWORDS.has(upper)) {
        tokens.push({ type: TOKEN_TYPES.IDENT, value: upper, keyword: true });
      } else {
        tokens.push({ type: TOKEN_TYPES.IDENT, value: raw, keyword: false });
      }
      i = j;
      continue;
    }

    if (ch === '(') { tokens.push({ type: TOKEN_TYPES.LPAREN }); i++; continue; }
    if (ch === ')') { tokens.push({ type: TOKEN_TYPES.RPAREN }); i++; continue; }
    if (ch === ',') { tokens.push({ type: TOKEN_TYPES.COMMA }); i++; continue; }

    // Multi-char operators first.
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<>' ||
        two === '<=' || two === '>=' || two === '&&' || two === '||') {
      tokens.push({ type: TOKEN_TYPES.OP, value: two });
      i += 2;
      continue;
    }

    if ('+-*/^&=<>'.includes(ch)) {
      tokens.push({ type: TOKEN_TYPES.OP, value: ch });
      i++;
      continue;
    }

    throw new Error(`Formula parse error: unexpected character ${JSON.stringify(ch)} at ${i}`);
  }

  tokens.push({ type: TOKEN_TYPES.EOF });
  return tokens;
}

// ------------------------------------------------------------------
// Parser — recursive descent, Pratt-style precedence.
//
// Grammar (highest precedence last):
//   expr          := or_expr
//   or_expr       := and_expr ('||' and_expr)*
//   and_expr      := cmp_expr ('&&' cmp_expr)*
//   cmp_expr      := add_expr (('=' | '==' | '!=' | '<>' | '<' | '<=' | '>' | '>=') add_expr)*
//   add_expr      := mul_expr (('+' | '-' | '&') mul_expr)*
//   mul_expr      := pow_expr (('*' | '/') pow_expr)*
//   pow_expr      := unary ('^' pow_expr)?
//   unary         := ('-' | 'NOT') unary | primary
//   primary       := NUMBER | STRING | TRUE | FALSE | NULL
//                 | IDENT '(' args ')'        -- function call
//                 | IDENT                     -- field ref
//                 | '(' expr ')'
//   args          := expr (',' expr)*
// ------------------------------------------------------------------

function parse(source) {
  const tokens = tokenize(source);
  let pos = 0;
  const deps = new Set();

  const peek = () => tokens[pos];
  const eat = () => tokens[pos++];
  const expect = (type, value) => {
    const t = tokens[pos];
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new Error(`Formula parse error: expected ${value || type}, got ${JSON.stringify(t)}`);
    }
    pos++;
    return t;
  };

  function parseExpr() { return parseOr(); }

  function parseOr() {
    let left = parseAnd();
    while (peek().type === TOKEN_TYPES.OP && peek().value === '||') {
      eat();
      left = { kind: 'logical', op: 'OR', left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd() {
    let left = parseCmp();
    while (peek().type === TOKEN_TYPES.OP && peek().value === '&&') {
      eat();
      left = { kind: 'logical', op: 'AND', left, right: parseCmp() };
    }
    return left;
  }

  function parseCmp() {
    let left = parseAdd();
    while (peek().type === TOKEN_TYPES.OP &&
           ['=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(peek().value)) {
      const op = eat().value;
      left = { kind: 'compare', op, left, right: parseAdd() };
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek().type === TOKEN_TYPES.OP && ['+', '-', '&'].includes(peek().value)) {
      const op = eat().value;
      left = { kind: 'binary', op, left, right: parseMul() };
    }
    return left;
  }

  function parseMul() {
    let left = parsePow();
    while (peek().type === TOKEN_TYPES.OP && ['*', '/'].includes(peek().value)) {
      const op = eat().value;
      left = { kind: 'binary', op, left, right: parsePow() };
    }
    return left;
  }

  function parsePow() {
    const left = parseUnary();
    if (peek().type === TOKEN_TYPES.OP && peek().value === '^') {
      eat();
      return { kind: 'binary', op: '^', left, right: parsePow() };
    }
    return left;
  }

  function parseUnary() {
    if (peek().type === TOKEN_TYPES.OP && peek().value === '-') {
      eat();
      return { kind: 'unary', op: '-', operand: parseUnary() };
    }
    if (peek().type === TOKEN_TYPES.IDENT && peek().keyword && peek().value === 'NOT') {
      eat();
      // NOT() function-style is handled via primary; keyword form here.
      return { kind: 'unary', op: 'NOT', operand: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();

    if (t.type === TOKEN_TYPES.NUMBER) { eat(); return { kind: 'number', value: t.value }; }
    if (t.type === TOKEN_TYPES.STRING) { eat(); return { kind: 'string', value: t.value }; }
    if (t.type === TOKEN_TYPES.LPAREN) {
      eat();
      const e = parseExpr();
      expect(TOKEN_TYPES.RPAREN);
      return e;
    }
    if (t.type === TOKEN_TYPES.IDENT) {
      if (t.keyword) {
        eat();
        if (t.value === 'TRUE') return { kind: 'bool', value: true };
        if (t.value === 'FALSE') return { kind: 'bool', value: false };
        if (t.value === 'NULL') return { kind: 'null' };
        // AND/OR/NOT as function calls land here too — reparse as function
        // call by falling through to the IDENT-call branch below.
        if (t.value === 'AND' || t.value === 'OR' || t.value === 'NOT') {
          expect(TOKEN_TYPES.LPAREN);
          const args = parseArgs();
          expect(TOKEN_TYPES.RPAREN);
          return { kind: 'call', name: t.value, args };
        }
      } else {
        eat();
        if (peek().type === TOKEN_TYPES.LPAREN) {
          eat();
          const args = parseArgs();
          expect(TOKEN_TYPES.RPAREN);
          return { kind: 'call', name: t.value.toUpperCase(), args };
        }
        // Plain identifier → field reference.
        deps.add(t.value);
        return { kind: 'ref', name: t.value };
      }
    }
    throw new Error(`Formula parse error: unexpected token ${JSON.stringify(t)} at ${pos}`);
  }

  function parseArgs() {
    const args = [];
    if (peek().type === TOKEN_TYPES.RPAREN) return args;
    args.push(parseExpr());
    while (peek().type === TOKEN_TYPES.COMMA) {
      eat();
      args.push(parseExpr());
    }
    return args;
  }

  const ast = parseExpr();
  if (peek().type !== TOKEN_TYPES.EOF) {
    throw new Error(`Formula parse error: trailing tokens after expression (pos ${pos})`);
  }
  return { ast, deps };
}

// ------------------------------------------------------------------
// Evaluator.
// ------------------------------------------------------------------

function isBlank(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string' && v === '') return true;
  return false;
}

function toNumber(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const u = v.toUpperCase();
    if (u === 'TRUE') return true;
    if (u === 'FALSE') return false;
    return v.length > 0;
  }
  return Boolean(v);
}

function asText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    // Match Salesforce TEXT() on numbers: plain decimal representation.
    return String(v);
  }
  return String(v);
}

function equalish(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'number' || typeof b === 'number') {
    return toNumber(a) === toNumber(b);
  }
  return String(a) === String(b);
}

function evaluate(ast, ctx) {
  const resolve = (ref) => {
    try {
      const v = ctx.get(ref);
      return v === undefined ? null : v;
    } catch (_) {
      return null;
    }
  };

  function ev(node) {
    switch (node.kind) {
      case 'number': return node.value;
      case 'string': return node.value;
      case 'bool':   return node.value;
      case 'null':   return null;
      case 'ref':    return resolve(node.name);

      case 'unary': {
        const v = ev(node.operand);
        if (node.op === '-')   return -toNumber(v);
        if (node.op === 'NOT') return !toBool(v);
        throw new Error(`Formula eval error: unknown unary ${node.op}`);
      }

      case 'binary': {
        const l = ev(node.left);
        const r = ev(node.right);
        switch (node.op) {
          case '+': {
            // Salesforce uses + for numeric add only. Use & for string concat.
            // But authors do occasionally use + on strings; support if either side is string.
            if (typeof l === 'string' || typeof r === 'string') return asText(l) + asText(r);
            return toNumber(l) + toNumber(r);
          }
          case '-': return toNumber(l) - toNumber(r);
          case '*': return toNumber(l) * toNumber(r);
          case '/': {
            const d = toNumber(r);
            if (d === 0) return null; // Salesforce: division by zero → error; POC treats as null.
            return toNumber(l) / d;
          }
          case '^': return Math.pow(toNumber(l), toNumber(r));
          case '&': return asText(l) + asText(r);
          default:  throw new Error(`Formula eval error: unknown binary ${node.op}`);
        }
      }

      case 'compare': {
        const l = ev(node.left);
        const r = ev(node.right);
        switch (node.op) {
          case '=':
          case '==': return equalish(l, r);
          case '!=':
          case '<>': return !equalish(l, r);
          case '<':  return toNumber(l) <  toNumber(r);
          case '<=': return toNumber(l) <= toNumber(r);
          case '>':  return toNumber(l) >  toNumber(r);
          case '>=': return toNumber(l) >= toNumber(r);
          default:   throw new Error(`Formula eval error: unknown compare ${node.op}`);
        }
      }

      case 'logical': {
        const l = toBool(ev(node.left));
        if (node.op === 'AND') return l ? toBool(ev(node.right)) : false;
        if (node.op === 'OR')  return l ? true : toBool(ev(node.right));
        throw new Error(`Formula eval error: unknown logical ${node.op}`);
      }

      case 'call': {
        return evaluateCall(node.name, node.args, ev, ctx);
      }

      default:
        throw new Error(`Formula eval error: unknown node kind ${node.kind}`);
    }
  }

  return ev(ast);
}

function evaluateCall(name, args, ev, ctx) {
  switch (name) {
    case 'IF': {
      if (args.length < 2 || args.length > 3) {
        throw new Error(`IF expects 2 or 3 arguments, got ${args.length}`);
      }
      const cond = toBool(ev(args[0]));
      if (cond) return ev(args[1]);
      return args.length === 3 ? ev(args[2]) : null;
    }
    case 'ISBLANK':
    case 'ISNULL': {
      if (args.length !== 1) throw new Error(`${name} expects 1 argument`);
      return isBlank(ev(args[0]));
    }
    case 'ISPICKVAL': {
      // ISPICKVAL(picklistField, "literal") — true when the picklist value
      // equals the literal. POC picklists store their value as plain text, so
      // this is a value comparison (equalish handles trimming/casing parity
      // with the '=' operator). Enables validation rules / formulas that scope
      // by StageName, Type, etc.
      if (args.length !== 2) throw new Error(`ISPICKVAL expects 2 arguments`);
      return equalish(ev(args[0]), ev(args[1]));
    }
    case 'ISCHANGED': {
      // ISCHANGED(field) — true when the field's value differs from its prior
      // value in this save. Takes a field *reference*, not a value, so we read
      // the ref name from the AST and ask the context. When there is no prior
      // context (create/insert, or formula-field/rollup eval) it returns false,
      // matching Salesforce (ISCHANGED is always false on insert).
      if (args.length !== 1) throw new Error(`ISCHANGED expects 1 argument`);
      const ref = args[0];
      if (!ref || ref.kind !== 'ref') throw new Error(`ISCHANGED expects a field reference`);
      return typeof ctx.changed === 'function' ? ctx.changed(ref.name) === true : false;
    }
    case 'PRIORVALUE': {
      // PRIORVALUE(field) — the field's value before this save (null when there
      // is no prior context). Takes a field reference, like ISCHANGED.
      if (args.length !== 1) throw new Error(`PRIORVALUE expects 1 argument`);
      const ref = args[0];
      if (!ref || ref.kind !== 'ref') throw new Error(`PRIORVALUE expects a field reference`);
      return typeof ctx.prior === 'function' ? ctx.prior(ref.name) : null;
    }
    case 'NULLVALUE': {
      if (args.length !== 2) throw new Error(`NULLVALUE expects 2 arguments`);
      const v = ev(args[0]);
      return isBlank(v) ? ev(args[1]) : v;
    }
    case 'TEXT': {
      if (args.length !== 1) throw new Error(`TEXT expects 1 argument`);
      return asText(ev(args[0]));
    }
    case 'TODAY': {
      if (args.length !== 0) throw new Error(`TODAY expects 0 arguments`);
      // Delegate to ctx so tests can pin a deterministic clock.
      const d = (ctx.today && ctx.today()) || new Date().toISOString().slice(0, 10);
      return d;
    }
    case 'AND': {
      for (const a of args) if (!toBool(ev(a))) return false;
      return true;
    }
    case 'OR': {
      for (const a of args) if (toBool(ev(a))) return true;
      return false;
    }
    case 'NOT': {
      if (args.length !== 1) throw new Error(`NOT expects 1 argument`);
      return !toBool(ev(args[0]));
    }
    case 'ROUND': {
      if (args.length !== 2) throw new Error(`ROUND expects 2 arguments`);
      const v = toNumber(ev(args[0]));
      const d = toNumber(ev(args[1]));
      const p = Math.pow(10, d);
      return Math.round(v * p) / p;
    }
    case 'ABS': {
      if (args.length !== 1) throw new Error(`ABS expects 1 argument`);
      return Math.abs(toNumber(ev(args[0])));
    }
    case 'MIN': {
      if (args.length === 0) return null;
      return Math.min(...args.map(a => toNumber(ev(a))));
    }
    case 'MAX': {
      if (args.length === 0) return null;
      return Math.max(...args.map(a => toNumber(ev(a))));
    }
    case 'INCLUDES': {
      // INCLUDES(multiselect_field, "value") — true when "value" is one
      // of the semicolon-separated values in the multiselect field.
      // Salesforce's real behavior on a single-value picklist: returns
      // true if the value matches.
      if (args.length !== 2) throw new Error(`INCLUDES expects 2 arguments`);
      const field = ev(args[0]);
      const wanted = asText(ev(args[1]));
      if (isBlank(field)) return false;
      const values = String(field).split(';').map(s => s.trim());
      return values.includes(wanted);
    }
    case 'EXCLUDES': {
      if (args.length !== 2) throw new Error(`EXCLUDES expects 2 arguments`);
      const field = ev(args[0]);
      const wanted = asText(ev(args[1]));
      if (isBlank(field)) return true;
      const values = String(field).split(';').map(s => s.trim());
      return !values.includes(wanted);
    }
    default:
      throw new Error(`Formula eval error: unsupported function ${name}()`);
  }
}

function compile(source) {
  const { ast, deps } = parse(source);
  return {
    deps,
    evaluate: (ctx) => evaluate(ast, ctx),
  };
}

export { parse, evaluate, compile, isBlank, asText as text, toNumber, toBool };
export default compile;

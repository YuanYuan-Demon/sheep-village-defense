import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const filename = fileURLToPath(import.meta.url);
export const defaultSwf = path.resolve(path.dirname(filename), '../../archive/flash-original/MainClass.swf');

type Constant = string | number | boolean | null | undefined | { index: number; kind: number };
type Multiname = { ns?: number; name?: number; generic?: number; parameters?: number[] };
type Trait = { name: string; kind: number; type?: string; value?: Constant; method?: number };
type ClassInfo = { name: string; base: string; init: number; instance: Trait[]; cinit?: number; static?: Trait[] };
type Operand = number | string | null;
type Instruction = { offset: number; op: string; args: Operand[] };

class Reader {
  readonly bytes: Buffer;
  pos = 0;
  constructor(bytes: Buffer) { this.bytes = bytes; }
  take(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || this.pos + n > this.bytes.length)
      throw Error('Truncated or invalid byte range at ' + this.pos);
    const value = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return value;
  }
  byte() { return this.take(1)[0]; }
  u16() { return this.take(2).readUInt16LE(0); }
  u32() { return this.take(4).readUInt32LE(0); }
  s24() { return this.take(3).readIntLE(0, 3); }
  varuint() {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.byte();
      value |= (b & 127) << (i * 7);
      if (!(b & 128)) return value >>> 0;
    }
    throw Error('Unterminated ABC integer at ' + this.pos);
  }
  string() { return this.take(this.varuint()).toString('utf8'); }
  cstring() {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw Error('Unterminated SWF string');
    const value = this.take(end - this.pos).toString('utf8');
    this.byte();
    return value;
  }
  repeat<T>(n: number, read: () => T): T[] {
    // Each ABC entry consumes at least one byte.
    if (n > this.bytes.length - this.pos) throw Error('Invalid ABC entry count');
    return Array.from({ length: n }, read);
  }
  pool<T>(read: () => T): (T | null)[] { return [null, ...this.repeat(Math.max(0, this.varuint() - 1), read)]; }
}

export function readSwf(raw: Buffer) {
  if (raw.length < 8) throw Error('Truncated SWF header');
  const signature = raw.toString('ascii', 0, 3);
  const declared = raw.readUInt32LE(4);
  if (declared < 8 || declared > 64 * 1024 * 1024) throw Error('Unsupported SWF size');
  const body = signature === 'CWS' ? zlib.inflateSync(raw.subarray(8), { maxOutputLength: declared - 8 })
    : signature === 'FWS' ? raw.subarray(8) : null;
  if (!body) throw Error('Only CWS and FWS are supported');
  if (body.length !== declared - 8) throw Error('SWF length mismatch');
  const reader = new Reader(body);
  const rectBytes = Math.ceil((5 + 4 * (body[0] >> 3)) / 8);
  reader.take(rectBytes);
  const displayFps = reader.u16() / 256;
  reader.u16(); // frame count
  const abc = [];
  let tagCount = 0, ended = false;
  while (reader.pos < body.length) {
    const header = reader.u16();
    const tag = header >>> 6;
    const length = (header & 63) === 63 ? reader.u32() : header & 63;
    const payload = new Reader(reader.take(length));
    tagCount++;
    if (tag === 82) {
      payload.u32(); // flags
      const name = payload.cstring();
      abc.push({ name, bytes: payload.take(payload.bytes.length - payload.pos) });
    }
    if (tag === 0) { ended = true; break; }
  }
  if (!ended) throw Error('Missing SWF End tag');
  return { version: raw[3], displayFps, tagCount, abc, sha256: crypto.createHash('sha256').update(raw).digest('hex') };
}

export function readAbc(bytes: Buffer) {
  const r = new Reader(bytes), u = () => r.varuint();
  const minor = r.u16(), major = r.u16();
  const ints = r.pool(() => u() | 0), uints = r.pool(u);
  const doubles = r.pool(() => r.take(8).readDoubleLE(0));
  const strings = r.pool(() => r.string());
  const namespaces = r.pool(() => ({ kind: r.byte(), name: u() }));
  r.pool(() => r.repeat(u(), u)); // namespace sets
  const names = r.pool<Multiname>(() => {
    const kind = r.byte();
    switch (kind) {
      case 7: case 13: return { ns: u(), name: u() };
      case 15: case 16: return { name: u() };
      case 17: case 18: return {};
      case 9: case 14: { const name = u(); u(); return { name }; }
      case 27: case 28: u(); return {};
      case 29: return { generic: u(), parameters: r.repeat(u(), u) };
      default: throw Error('Unsupported ABC multiname kind ' + kind);
    }
  });
  const name = (index: number): string => {
    if (!index) return '*';
    const entry = names[index];
    if (!entry) throw Error('Invalid multiname index ' + index);
    return (entry.name === undefined ? undefined : strings[entry.name]) || '[runtime]';
  };
  const qualifiedName = (index: number) => {
    const entry = names[index];
    const nsIndex = entry?.ns === undefined ? undefined : namespaces[entry.ns]?.name;
    const ns = nsIndex === undefined ? undefined : strings[nsIndex];
    return ns ? ns + '::' + name(index) : name(index);
  };
  const constant = (index: number, kind: number): Constant => {
    switch (kind) {
      case 1: return strings[index];
      case 3: return ints[index];
      case 4: return uints[index];
      case 6: return doubles[index];
      case 10: return false;
      case 11: return true;
      case 12: return null;
      case 0: return undefined;
      default: return { index, kind };
    }
  };
  const methodCount = u();
  const methodSignatures = r.repeat(methodCount, () => {
    const n = u();
    const returnType = name(u());
    const parameters = r.repeat(n, () => name(u()));
    u();
    const flags = r.byte();
    const defaults = flags & 8 ? r.repeat(u(), () => { const index = u(); return constant(index, r.byte()); }) : [];
    if (flags & 128) r.repeat(n, u);
    return { returnType, parameters, defaults };
  });
  r.repeat(u(), () => { u(); const count = u(); r.repeat(count * 2, u); });
  function traits() {
    return r.repeat(u(), () => {
      const traitName = name(u()), flags = r.byte(), kind = flags & 15;
      const trait: Trait = { name: traitName, kind };
      switch (kind) {
        case 0: case 6: {
          u(); trait.type = name(u());
          const index = u();
          if (index) trait.value = constant(index, r.byte());
          break;
        }
        case 1: case 2: case 3: u(); trait.method = u(); break;
        case 4: case 5: u(); u(); break;
        default: throw Error('Unsupported trait kind ' + kind);
      }
      if (flags & 64) r.repeat(u(), u);
      return trait;
    });
  }
  const classes = r.repeat<ClassInfo>(u(), () => {
    const className = qualifiedName(u()), base = qualifiedName(u());
    const flags = r.byte();
    if (flags & 8) u();
    r.repeat(u(), u);
    return { name: className, base, init: u(), instance: traits() };
  });
  for (const cls of classes) { cls.cinit = u(); cls.static = traits(); }
  r.repeat(u(), () => { u(); traits(); });
  const bodies = new Map<number, Buffer>(), exceptionTargets = new Map<number, number[]>();
  r.repeat(u(), () => {
    const method = u();
    u(); u(); u(); u();
    bodies.set(method, r.take(u()));
    const exceptions = r.repeat(u(), () => r.repeat(5, u));
    exceptionTargets.set(method, exceptions.map(row => row[2]));
    traits();
  });
  if (r.pos !== bytes.length) throw Error('Trailing ABC bytes');
  return { minor, major, classes, bodies, name, strings, ints, uints, doubles, methodSignatures, exceptionTargets };
}

const zero: Record<number, string> = {
  0x02:'nop',0x03:'throw',0x09:'label',0x1c:'pushwith',0x1d:'popscope',0x1e:'nextname',0x1f:'hasnext',
  0x20:'pushnull',0x21:'pushundefined',0x23:'nextvalue',0x26:'pushtrue',0x27:'pushfalse',0x28:'pushnan',
  0x29:'pop',0x2a:'dup',0x2b:'swap',0x30:'pushscope',0x47:'returnvoid',0x48:'returnvalue',0x57:'newactivation',
  0x64:'getglobalscope',0x70:'convert_s',0x71:'esc_xelem',0x72:'esc_xattr',0x73:'convert_i',0x74:'convert_u',
  0x75:'convert_d',0x76:'convert_b',0x77:'convert_o',0x78:'checkfilter',0x81:'coerce_b',0x82:'coerce_a',
  0x83:'coerce_i',0x84:'coerce_d',0x85:'coerce_s',0x87:'astypelate',0x88:'coerce_u',0x89:'coerce_o',
  0x90:'negate',0x91:'increment',0x93:'decrement',0x95:'typeof',0x96:'not',0x97:'bitnot',
  0xa0:'add',0xa1:'subtract',0xa2:'multiply',0xa3:'divide',0xa4:'modulo',0xa5:'lshift',0xa6:'rshift',
  0xa7:'urshift',0xa8:'bitand',0xa9:'bitor',0xaa:'bitxor',0xab:'equals',0xac:'strictequals',
  0xad:'lessthan',0xae:'lessequals',0xaf:'greaterthan',0xb0:'greaterequals',0xb1:'instanceof',0xb3:'istypelate',0xb4:'in',
  0xc0:'increment_i',0xc1:'decrement_i',0xc4:'negate_i',0xc5:'add_i',0xc6:'subtract_i',0xc7:'multiply_i',
  0xd0:'getlocal0',0xd1:'getlocal1',0xd2:'getlocal2',0xd3:'getlocal3',
  0xd4:'setlocal0',0xd5:'setlocal1',0xd6:'setlocal2',0xd7:'setlocal3'
};
const named: Record<number, string> = {
  0x04:'getsuper',0x05:'setsuper',0x59:'getdescendants',0x5d:'findpropstrict',0x5e:'findproperty',
  0x5f:'finddef',0x60:'getlex',0x61:'setproperty',0x66:'getproperty',0x68:'initproperty',0x6a:'deleteproperty',
  0x80:'coerce',0x86:'astype',0xb2:'istype'
};
const calls: Record<number, string> = { 0x45:'callsuper',0x46:'callproperty',0x4a:'constructprop',0x4c:'callproplex',
  0x4e:'callsupervoid',0x4f:'callpropvoid' };
const unsigned: Record<number, string> = { 0x08:'kill',0x25:'pushshort',0x31:'pushnamespace',0x40:'newfunction',0x41:'call',
  0x42:'construct',0x49:'constructsuper',0x53:'applytype',0x55:'newobject',0x56:'newarray',0x58:'newclass',
  0x5a:'newcatch',0x62:'getlocal',0x63:'setlocal',0x67:'getouterscope',0x6c:'getslot',0x6d:'setslot',
  0x6e:'getglobalslot',0x6f:'setglobalslot',0x92:'inclocal',0x94:'declocal',0xc2:'inclocal_i',0xc3:'declocal_i',
  0xf0:'debugline',0xf1:'debugfile',0xf2:'bkptline' };
const branches: Record<number, string> = { 0x0c:'ifnlt',0x0d:'ifnle',0x0e:'ifngt',0x0f:'ifnge',0x10:'jump',0x11:'iftrue',
  0x12:'iffalse',0x13:'ifeq',0x14:'ifne',0x15:'iflt',0x16:'ifle',0x17:'ifgt',0x18:'ifge',
  0x19:'ifstricteq',0x1a:'ifstrictne' };

export function disassemble(abc: ReturnType<typeof readAbc>, method: number) {
  const body = abc.bodies.get(method);
  if (!body) throw Error('Method has no ABC body: ' + method);
  const r = new Reader(body), u = () => r.varuint(), instructions: Instruction[] = [];
  while (r.pos < body.length) {
    const offset = r.pos, code = r.byte();
    let op: string, args: Operand[] = [];
    if (zero[code]) op = zero[code];
    else if (named[code]) { op = named[code]; args = [abc.name(u())]; }
    else if (calls[code]) { op = calls[code]; args = [abc.name(u()), u()]; }
    else if (unsigned[code]) { op = unsigned[code]; args = [u()]; }
    else if (branches[code]) { op = branches[code]; const delta = r.s24(); args = [r.pos + delta]; }
    else if (code === 0x1b) {
      op = 'lookupswitch';
      const fallback = offset + r.s24(), lastCase = u();
      args = [fallback, ...r.repeat(lastCase + 1, () => offset + r.s24())];
    } else if (code === 0x24) { op = 'pushbyte'; args = [r.take(1).readInt8(0)]; }
    else if (code === 0x2c) { op = 'pushstring'; args = [abc.strings[u()]]; }
    else if (code === 0x2d) { op = 'pushint'; args = [abc.ints[u()]]; }
    else if (code === 0x2e) { op = 'pushuint'; args = [abc.uints[u()]]; }
    else if (code === 0x2f) { op = 'pushdouble'; args = [abc.doubles[u()]]; }
    else if (code === 0x65) { op = 'getscopeobject'; args = [r.byte()]; }
    else if (code === 0x32 || code === 0x43 || code === 0x44) {
      op = { 0x32:'hasnext2',0x43:'callmethod',0x44:'callstatic' }[code]; args = [u(), u()];
    } else if (code === 0xef) { op = 'debug'; args = [r.byte(), u(), r.byte(), u()]; }
    else throw Error('Unsupported opcode 0x' + code.toString(16) + ' at ' + offset + ' in method ' + method);
    instructions.push({ offset, op, args });
  }
  const boundaries = new Set(instructions.map(row => row.offset));
  const isBranch = (row: Instruction) => Object.values(branches).includes(row.op) || row.op === 'lookupswitch';
  const incoming = new Set(instructions.filter(isBranch).flatMap(row => row.args));
  for (const target of abc.exceptionTargets?.get(method) ?? []) incoming.add(target);
  for (let i = 0; i < instructions.length; i++) {
    const row = instructions[i];
    if (!isBranch(row)) continue;
    for (const dest of row.args) {
      if (typeof dest === 'number' && boundaries.has(dest)) continue;
      // Original compiler emits a dead jump to the method end after return.
      // Accept only an unconditional jump with no possible entry, never a live branch to EOF.
      if (dest === body.length && row.op === 'jump' && i > 0
        && ['returnvalue', 'returnvoid', 'throw'].includes(instructions[i-1].op)
        && !incoming.has(row.offset)) continue;
      throw Error('Branch does not target an instruction: ' + dest);
    }
  }
  return { byteLength: body.length, instructions };
}

export function inspect(raw: Buffer, className: string, methodName?: string, scope = 'instance') {
  const swf = readSwf(raw);
  const candidates = swf.abc.filter(entry => entry.name === className || entry.name.endsWith('/' + className));
  if (candidates.length !== 1) throw Error('Expected one matching ABC class: ' + className);
  const abc = readAbc(candidates[0].bytes);
  const cls = abc.classes.find(c => c.name.endsWith('::' + className) || c.name === className
    || c.name.replace('::', '.').replaceAll('.', '/') === className);
  if (!cls) throw Error('Class not found in ABC: ' + className);
  const metadata = { sha256: swf.sha256, version: swf.version, displayFps: swf.displayFps,
    tagCount: swf.tagCount, abcCount: swf.abc.length, class: cls.name, base: cls.base };
  if (!methodName) return { ...metadata, instance: cls.instance, static: cls.static };
  if (scope !== 'instance' && scope !== 'static') throw Error('Invalid method scope');
  const traits = cls[scope]!.filter(t => t.name === methodName && t.method !== undefined);
  if (traits.length !== 1) throw Error('Expected one matching method: ' + methodName);
  return { ...metadata, method: methodName, scope, signature: abc.methodSignatures[traits[0].method!],
    ...disassemble(abc, traits[0].method!) };
}

function main() {
  const { values } = parseArgs({ options: {
    swf: { type: 'string', default: defaultSwf },
    class: { type: 'string', default: 'MapTimer' },
    method: { type: 'string' },
    scope: { type: 'string', default: 'instance' },
  } });
  console.log(JSON.stringify(inspect(fs.readFileSync(values.swf), values.class, values.method, values.scope), null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}

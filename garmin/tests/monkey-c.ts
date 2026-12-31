import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import plugin from '@markw65/prettier-plugin-monkeyc';

// Runs the Monkey C of the watch app in Node, so that it can be tested without the tools from Garmin, which need an
// account there. It covers the part of the language that the app uses and refuses the rest. Where Monkey C is stricter
// than JavaScript, so is this: no missing names, no wrong number of arguments, no index out of bounds, no text compared
// with ==, whole numbers divide to whole numbers of 32 bits, and private things stay private.

type Node = any;

/** A number with a decimal point. Monkey C treats those differently, and JavaScript cannot tell 2.0 from 2. */
export class Float {
  readonly v: number;
  constructor(v: number) {
    this.v = v;
  }
}
export class Sym {
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
}
/** Text and numbers are the only keys that the app uses. */
export class Dict {
  readonly map = new Map<unknown, unknown>();
}
export class Method {
  readonly target: any;
  readonly name: string;
  constructor(target: any, name: string) {
    this.target = target;
    this.name = name;
  }
  invoke(...args: unknown[]): unknown {
    return runtime.call(this.target, this.name, args, true);
  }
}

const symbols = new Map<string, Sym>();
export function sym(name: string): Sym {
  let s = symbols.get(name);
  if (!s) symbols.set(name, (s = new Sym(name)));
  return s;
}

export const num = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (v instanceof Float) return v.v;
  throw new Error(`Not a number: ${String(v)}`);
};

/** What the server or a test says, as the watch gets it. */
export function toMonkey(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(toMonkey);
  if (typeof v === 'number') return Number.isInteger(v) ? v : new Float(v);
  if (typeof v !== 'object' || v === null) return v;
  const dict = new Dict();
  for (const [key, value] of Object.entries(v)) dict.map.set(key, toMonkey(value));
  return dict;
}

export function fromMonkey(v: unknown): any {
  if (Array.isArray(v)) return v.map(fromMonkey);
  if (v instanceof Float) return v.v;
  if (v instanceof Sym) return `:${v.name}`;
  if (v instanceof Dict) return Object.fromEntries([...v.map].map(([key, value]) => [key instanceof Sym ? key.name : String(key), fromMonkey(value)]));
  return v;
}

const text = (v: unknown): string => (v === null ? 'null' : v instanceof Float ? v.v.toFixed(6) : String(v));

const stringMethods: Record<string, (s: string, ...args: any[]) => unknown> = {
  length: (s) => s.length,
  equals: (s, o) => s === o,
  substring: (s, a, b) => s.substring(a, b),
};
const numberMethods: Record<string, (n: number | Float, ...args: any[]) => unknown> = {
  toFloat: (n) => new Float(num(n)),
  toNumber: (n) => Math.trunc(num(n)),
  toString: (n: number | Float) => text(n),
  abs: (n: number | Float) => (n instanceof Float ? new Float(Math.abs(n.v)) : Math.abs(n)),
  format: (n, how) => {
    if (how !== '%02x') throw new Error(`Unknown format ${how}`);
    return num(n).toString(16).padStart(2, '0');
  },
};
const arrayMethods: Record<string, (a: unknown[], ...args: any[]) => unknown> = {
  size: (a) => a.length,
  add: (a, v) => (a.push(v), a),
};
const dictMethods: Record<string, (d: Dict, ...args: any[]) => unknown> = {
  hasKey: (d, key) => d.map.has(key),
  remove: (d, key) => void d.map.delete(key),
};

const methodsOf = (o: unknown): Record<string, (...args: any[]) => unknown> | null =>
  typeof o === 'string' ? stringMethods : typeof o === 'number' || o instanceof Float ? numberMethods : Array.isArray(o) ? arrayMethods : o instanceof Dict ? dictMethods : null;

/** The parts of the language that are not the same in JavaScript. The translated code calls these. */
export const runtime = {
  /** Counts what the app does, since a watch stops an app that does too much in one go. */
  steps: 0,
  sym,
  float: (v: number) => new Float(v),
  dict: (...entries: [unknown, unknown][]) => {
    const d = new Dict();
    for (const [k, v] of entries) d.map.set(k, v);
    return d;
  },
  array(size: number) {
    return new Array(size).fill(null);
  },
  bin(op: string, a: any, b: any): unknown {
    runtime.steps++;
    if (op === '==' || op === '!=') {
      if (typeof a === 'string' && typeof b === 'string') throw new Error(`Text needs equals, not ${op}: "${a}", "${b}"`);
      const numbers = (typeof a === 'number' || a instanceof Float) && (typeof b === 'number' || b instanceof Float);
      const same = numbers ? num(a) === num(b) : a === b;
      return op === '==' ? same : !same;
    }
    if (op === '+' && (typeof a === 'string' || typeof b === 'string')) return text(a) + text(b);
    const isFloat = a instanceof Float || b instanceof Float;
    const x = num(a);
    const y = num(b);
    switch (op) {
      case '<': return x < y;
      case '>': return x > y;
      case '<=': return x <= y;
      case '>=': return x >= y;
    }
    if ((op === '/' || op === '%') && y === 0 && !isFloat) throw new Error('Divided by zero');
    if (isFloat && (op === '%' || op === '|')) throw new Error(`${op} needs whole numbers`);
    const exact = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : op === '%' ? x % y : op === '|' ? x | y : NaN;
    if (isFloat) return new Float(exact);
    const whole = Math.trunc(exact) + 0;
    if (whole !== (whole | 0)) throw new Error(`Too large for a Number: ${x} ${op} ${y}`);
    return whole;
  },
  neg: (a: unknown) => (a instanceof Float ? new Float(-a.v) : 0 - num(a)),
  yes(v: unknown): boolean {
    runtime.steps++;
    if (typeof v !== 'boolean') throw new Error(`A condition must be true or false, not ${text(v)}`);
    return v;
  },
  idx(o: any, k: any): unknown {
    runtime.steps++;
    if (o instanceof Dict) return o.map.has(k) ? o.map.get(k) : null;
    if (!Array.isArray(o)) throw new Error(`Cannot look up ${text(k)} in ${text(o)}`);
    if (typeof k !== 'number' || k < 0 || k >= o.length) throw new Error(`Index ${text(k)} is out of bounds, size ${o.length}`);
    return o[k];
  },
  setIdx(o: any, k: any, v: unknown): unknown {
    runtime.steps++;
    if (o instanceof Dict) o.map.set(k, v);
    else {
      runtime.idx(o, k);
      o[k] = v;
    }
    return v;
  },
  get(o: any, name: string, inside: boolean): unknown {
    runtime.steps++;
    if (o === null || o === undefined) throw new Error(`Nothing has no ${name}`);
    if (methodsOf(o) || !(name in o)) throw new Error(`There is no ${name}`);
    runtime.guard(o, name, inside);
    return o[name];
  },
  set(o: any, name: string, v: unknown, inside: boolean): unknown {
    runtime.get(o, name, inside);
    return (o[name] = v);
  },
  call(o: any, name: string, args: unknown[], inside: boolean): unknown {
    runtime.steps++;
    if (o === null || o === undefined) throw new Error(`Nothing has no ${name}()`);
    const own = methodsOf(o);
    if (own) {
      const f = Object.hasOwn(own, name) ? own[name]! : null;
      if (!f || f.length > args.length + 1) throw new Error(`No ${name} for ${text(o)}, or not with ${args.length} arguments`);
      return f(o, ...args) ?? null;
    }
    if (name === 'method' && !(name in o)) return new Method(o, (args[0] as Sym).name);
    const f = name in o ? o[name] : null;
    if (typeof f !== 'function') throw new Error(`There is no ${name}()`);
    runtime.guard(o, name, inside);
    if (!(o instanceof Method) && f.length !== args.length) throw new Error(`${name}() takes ${f.length} arguments, not ${args.length}`);
    return f.apply(o, args) ?? null;
  },
  guard(o: any, name: string, inside: boolean): void {
    if (!inside && o.constructor?.$private?.has(name)) throw new Error(`${name} is private`);
  },
  create(type: any, args: unknown[]): unknown {
    if (!type.$translated) return new type(...args);
    const o = new type();
    runtime.call(o, 'initialize', args, true);
    return o;
  },
  is: (v: unknown, type: any): boolean => type.$is?.(v) ?? v instanceof type,
  has: (o: any, name: Sym): boolean => name.name in o,
};

const nameOf = (id: Node): string => (id.type === 'BinaryExpression' ? nameOf(id.left) : id.name);
const quote = (s: string): string => JSON.stringify(s);

/** Turns the files of the app into the text of one JavaScript function. */
class Translator {
  #members: ReadonlySet<string> | null = null;
  #base: string | null = null;
  #module: { readonly name: string; readonly names: ReadonlySet<string> } | null = null;
  #locals = new Set<string>();

  file(program: Node): string {
    return program.body.map((n: Node) => this.#top(n)).join('\n');
  }

  #top(n: Node): string {
    switch (n.type) {
      case 'ImportModule': return `G.${n.id.property.name} = Toybox.${n.id.property.name};`;
      case 'ClassDeclaration': return this.#class(n);
      case 'FunctionDeclaration': return `G.${n.id.name} = ${this.#function(n)};`;
      case 'ModuleDeclaration': {
        const { name } = n.id;
        const items: Node[] = n.body.body.map((b: Node) => b.item ?? b);
        this.#module = { name, names: new Set(items.flatMap((i) => i.declarations.map((d: Node) => nameOf(d.id)))) };
        const out = `G.${name} = {};\n${items.flatMap((i) => i.declarations.map((d: Node) => `G.${name}.${nameOf(d.id)} = ${this.#x(d.init)};`)).join('\n')}`;
        this.#module = null;
        return out;
      }
      default: throw new Error(`Cannot translate ${n.type}`);
    }
  }

  #class(n: Node): string {
    const items: Node[] = n.body.body.map((b: Node) => b.item);
    const fields = items.filter((i) => i.type === 'VariableDeclaration').flatMap((i) => i.declarations as Node[]);
    const functions = items.filter((i) => i.type === 'FunctionDeclaration');
    this.#members = new Set([...fields.map((f) => nameOf(f.id)), ...functions.map((f) => f.id.name), 'method']);
    this.#base = n.superClass ? (n.superClass.name ?? n.superClass.property.name) : null;
    const hidden = items.filter((i) => i.attrs?.access?.includes('private')).flatMap((i) => (i.declarations ? i.declarations.map((d: Node) => nameOf(d.id)) : [i.id.name]));
    const { name } = n.id;
    const out = `G.${name} = class ${name} extends ${n.superClass ? this.#x(n.superClass) : 'Object'} {
      static $translated = true;
      static $private = new Set(${JSON.stringify(hidden)});
      ${n.superClass ? '' : 'initialize() {}'}
      ${fields.map((f) => `${nameOf(f.id)} = ${f.init ? this.#x(f.init) : 'null'};`).join('\n')}
      ${functions.map((f) => `${f.id.name}${this.#function(f).slice('function'.length)}`).join('\n')}
    };`;
    this.#members = null;
    this.#base = null;
    return out;
  }

  #function(n: Node): string {
    const params: string[] = (n.params ?? []).map(nameOf);
    this.#locals = new Set(params);
    const body = this.#s(n.body);
    this.#locals = new Set();
    return `function(${params.join(', ')}) ${body}`;
  }

  #s(n: Node): string {
    switch (n.type) {
      case 'BlockStatement': return `{\n${n.body.map((b: Node) => this.#s(b)).join('\n')}\n}`;
      case 'VariableDeclaration': return `${this.#declare(n)};`;
      case 'ExpressionStatement': return `${this.#x(n.expression)};`;
      case 'ReturnStatement': return `return ${n.argument ? this.#x(n.argument) : 'null'};`;
      case 'IfStatement': return `if ($.yes(${this.#x(n.test)})) ${this.#s(n.consequent)}${n.alternate ? ` else ${this.#s(n.alternate)}` : ''}`;
      case 'WhileStatement': return `while ($.yes(${this.#x(n.test)})) ${this.#s(n.body)}`;
      case 'ForStatement': return `for (${n.init.type === 'VariableDeclaration' ? this.#declare(n.init) : this.#x(n.init)}; $.yes(${this.#x(n.test)}); ${this.#x(n.update)}) ${this.#s(n.body)}`;
      case 'BreakStatement': return 'break;';
      case 'ContinueStatement': return 'continue;';
      default: throw new Error(`Cannot translate ${n.type}`);
    }
  }

  #declare(n: Node): string {
    return `let ${n.declarations.map((d: Node) => {
      const init = d.init ? this.#x(d.init) : 'null';
      this.#locals.add(nameOf(d.id));
      return `${nameOf(d.id)} = ${init}`;
    }).join(', ')}`;
  }

  #name(name: string): string {
    if (this.#locals.has(name)) return name;
    if (this.#members?.has(name)) return `this.${name}`;
    if (this.#module?.names.has(name)) return `G.${this.#module.name}.${name}`;
    return `G.${name}`;
  }

  #assign(left: Node, value: string): string {
    if (left.type === 'Identifier') return `(${this.#name(left.name)} = ${value})`;
    if (left.computed) return `$.setIdx(${this.#x(left.object)}, ${this.#x(left.property)}, ${value})`;
    return `$.set(${this.#x(left.object)}, ${quote(left.property.name)}, ${value}, ${left.object.type === 'ThisExpression'})`;
  }

  #x(n: Node): string {
    switch (n.type) {
      case 'Literal':
        if (typeof n.value === 'number') return /^0x/i.test(n.raw) || !/[.ef]/i.test(n.raw) ? String(n.value) : `$.float(${n.value})`;
        return JSON.stringify(n.value);
      case 'Identifier': return this.#name(n.name);
      case 'ThisExpression': return 'this';
      case 'ArrayExpression': return `[${n.elements.map((e: Node) => this.#x(e)).join(', ')}]`;
      case 'SizedArrayExpression': return `$.array(${this.#x(n.size)})`;
      case 'ObjectExpression': return `$.dict(${n.properties.map((p: Node) => `[${this.#x(p.key)}, ${this.#x(p.value)}]`).join(', ')})`;
      case 'UnaryExpression':
        if (n.operator === ':') return `$.sym(${quote(n.argument.name)})`;
        if (n.operator === '!') return `!$.yes(${this.#x(n.argument)})`;
        if (n.operator === '-') return `$.neg(${this.#x(n.argument)})`;
        if (n.operator === ' as') return this.#x(n.argument);
        break;
      case 'LogicalExpression': return `($.yes(${this.#x(n.left)}) ${n.operator} $.yes(${this.#x(n.right)}))`;
      case 'ConditionalExpression': return `($.yes(${this.#x(n.test)}) ? ${this.#x(n.consequent)} : ${this.#x(n.alternate)})`;
      case 'BinaryExpression':
        if (n.operator === 'as') return this.#x(n.left);
        if (n.operator === 'instanceof') return `$.is(${this.#x(n.left)}, ${this.#x(n.right)})`;
        if (n.operator === 'has') return `$.has(${this.#x(n.left)}, ${this.#x(n.right)})`;
        return `$.bin(${quote(n.operator)}, ${this.#x(n.left)}, ${this.#x(n.right)})`;
      case 'AssignmentExpression':
        return this.#assign(n.left, n.operator === '=' ? this.#x(n.right) : `$.bin(${quote(n.operator.slice(0, -1))}, ${this.#x(n.left)}, ${this.#x(n.right)})`);
      case 'UpdateExpression': return this.#assign(n.argument, `$.bin(${quote(n.operator[0])}, ${this.#x(n.argument)}, 1)`);
      case 'NewExpression': return `$.create(${this.#x(n.callee)}, [${(n.arguments ?? []).map((a: Node) => this.#x(a)).join(', ')}])`;
      case 'MemberExpression':
        if (n.computed) return `$.idx(${this.#x(n.object)}, ${this.#x(n.property)})`;
        return `$.get(${this.#x(n.object)}, ${quote(n.property.name)}, ${n.object.type === 'ThisExpression'})`;
      case 'CallExpression': {
        const args = `[${n.arguments.map((a: Node) => this.#x(a)).join(', ')}]`;
        const { callee } = n;
        if (callee.type === 'Identifier') {
          return this.#members?.has(callee.name) ? `$.call(this, ${quote(callee.name)}, ${args}, true)` : `$.call(G, ${quote(callee.name)}, ${args}, true)`;
        }
        // How Monkey C calls the constructor of the class that this one extends.
        if (callee.object.type === 'Identifier' && callee.object.name === this.#base) return `super.${callee.property.name}(...${args})`;
        return `$.call(${this.#x(callee.object)}, ${quote(callee.property.name)}, ${args}, ${callee.object.type === 'ThisExpression'})`;
      }
    }
    throw new Error(`Cannot translate ${n.type} ${n.operator ?? ''}`);
  }
}

/** Loads all files of a folder. Returns everything that is global in them. */
export function load(folder: string, toybox: object): Record<string, any> {
  // A name that does not exist is an error, not undefined.
  const strict = (o: object, what: string): any => new Proxy(o, {
    get: (t: any, key) => {
      if (typeof key === 'string' && !(key in t)) throw new Error(`${what} has no ${key}`);
      return t[key];
    },
  });
  const modules = strict(Object.fromEntries(Object.entries(toybox).map(([name, module]) => [name, strict(module, name)])), 'Toybox');
  const globals: Record<string, any> = {};
  const programs = readdirSync(folder).filter((f) => f.endsWith('.mc')).map((f) => plugin.parsers.monkeyc!.parse(readFileSync(join(folder, f), 'utf8'), {} as never));
  const translator = new Translator();
  const code = programs.map((p) => translator.file(p)).join('\n');
  new Function('G', '$', 'Toybox', `"use strict";\n${code}`)(strict(globals, 'The app'), runtime, modules);
  return globals;
}

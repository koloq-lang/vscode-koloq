// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveToolchain, toolPath } from '../../build/resolver';
import { koloqTree, kqxOption } from './fixture';
import { scopeOfWord } from './tokenize';

/** The grammar and the snippets against the language: the specification, the compiler. */
suite('Koloq syntax', () => {
  const root = path.resolve(__dirname, '../../..');
  const grammar = fs.readFileSync(path.join(root, 'syntaxes', 'koloq.tmLanguage.json'), 'utf8');
  const snippets = JSON.parse(fs.readFileSync(path.join(root, 'snippets', 'koloq.code-snippets'), 'utf8'));
  const repository = JSON.parse(grammar).repository;

  /** The snippet `name`, its placeholders at their defaults. */
  const expanded = (name: string) => (snippets[name].body as string[]).join('\n')
    .replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\{\d+\}/g, '');

  test('every keyword of spec 1.3 is in the grammar, but constructor and actor', () => {
    const spec = fs.readFileSync(koloqTree('doc/lang/spec/01-lexical.md'), 'utf8');
    const list = spec.slice(spec.indexOf('These words are **keywords**'), spec.indexOf('`init` names constructors'));
    const words = [...list.matchAll(/`([a-z][a-z0-9]*)`/g)].map(m => m[1]);
    assert.ok(words.includes('await') && words.includes('async'));
    for (const word of words) {
      assert.match(grammar, new RegExp(`\\b${word}\\b`), word);
    }
    const keywords = JSON.stringify(repository.keywords);
    assert.doesNotMatch(keywords, /\bconstructor\b/);
    assert.doesNotMatch(keywords, /\bactor\b/);
  });

  test('await, async, within and replyto are control flow', () => {
    const control = repository.keywords.patterns.find((p: { name: string }) => p.name === 'keyword.control.kq');
    assert.match(control.match, /\|await\|async\|within\|replyto\)/);
  });

  test('an import, with or without an alias, and a module name (spec 12.2 rules 2 and 5)', () => {
    const [imports, modules] = repository.imports.patterns.map((p: { match: string }) => new RegExp(p.match));
    const scopes = (rule: { captures: Record<string, { name: string }> }, m: RegExpMatchArray) =>
      Object.entries(rule.captures).filter(([i]) => m[+i] !== undefined).map(([i, c]) => `${m[+i]}:${c.name}`);
    const rule = repository.imports.patterns[0];
    assert.deepStrictEqual(scopes(rule, 'import io'.match(imports)!),
      ['import:keyword.other.declaration.kq', 'io:entity.name.namespace.kq']);
    assert.deepStrictEqual(scopes(rule, '    import encoding.json as json'.match(imports)!),
      ['import:keyword.other.declaration.kq', 'encoding.json:entity.name.namespace.kq',
        'as:keyword.other.declaration.kq', 'json:entity.name.namespace.kq']);
    assert.deepStrictEqual(scopes(rule, 'import log as std_log // the stdlib\'s'.match(imports)!).slice(-1),
      ['std_log:entity.name.namespace.kq']);
    // `as` is not reserved: outside an import it is an identifier, and no rule names it
    assert.strictEqual('var as = 1'.match(imports), null);
    assert.doesNotMatch(JSON.stringify(repository.keywords), /\bas\b/);
    assert.deepStrictEqual(scopes(repository.imports.patterns[1], 'module foo.log'.match(modules)!),
      ['module:keyword.other.declaration.kq', 'foo.log:entity.name.namespace.kq']);
    // the rule comes before the qualified accesses, which would take `encoding.json`
    const order = JSON.parse(grammar).patterns.map((p: { include: string }) => p.include);
    assert.ok(order.indexOf('#imports') < order.indexOf('#qualified-access'));
    assert.strictEqual(expanded('Import As'), 'import encoding.json as json');
  });

  const KD = 'keyword.other.declaration.kq';
  const KC = 'keyword.control.kq';
  const KX = 'keyword.operator.expression.kq';
  const CLASS = 'entity.name.type.class.kq';
  const PARENT = 'entity.other.inherited-class.kq';
  const TYPE = 'entity.name.type.kq';
  const FN = 'entity.name.function.kq';

  /** Each [line, word, scope]: the word of the line is shown with that scope (the n-th one, after a #). */
  async function expectScopes(cases: [string, string, string][]): Promise<void> {
    const wrong: string[] = [];
    for (const [line, word, scope] of cases) {
      const [w, n] = word.split('#');
      const got = await scopeOfWord('source.koloq', line, w, n ? +n : 0);
      if (got !== scope) {
        wrong.push(`${line} -- ${word}: ${got}, expected ${scope}`);
      }
    }
    assert.deepStrictEqual(wrong, []);
  }

  test('the heads of declarations: exclusive, partial, actor, interface, implements (spec 1.3, 8.12, 8.15, 15.1, 15.3, 15.7)', async () => {
    await expectScopes([
      ['export partial actor class Worker extends Actor {', 'partial', KD],
      ['export partial actor class Worker extends Actor {', 'actor', KD],
      ['export partial actor class Worker extends Actor {', 'Worker', CLASS],
      ['export partial actor class Worker extends Actor {', 'Actor', PARENT],
      ['export required partial actor class Sink extends Actor {', 'required', KD],
      ['partial class Box<T> {', 'Box', CLASS],
      ['exclusive class Lock {', 'exclusive', KD],
      ['exclusive partial class Lock {', 'partial', KD],
      ['interface Shape { fn area() -> int32 }', 'interface', KD],
      ['interface Shape { fn area() -> int32 }', 'Shape', CLASS],
      ['interface Shape { fn area() -> int32 }', 'area', FN],
      ['export interface Shape', 'interface', KD],
      ['actor interface Greeter { fn greet(who : string) -> string }', 'actor', KD],
      ['actor interface Greeter { fn greet(who : string) -> string }', 'interface', KD],
      ['interface Solid extends Shape', 'Shape', PARENT],
      ['class Square extends Base implements Shape, Named {', 'implements', KD],
      ['class Square extends Base implements Shape, Named {', 'Shape', PARENT],
      ['class Square extends Base implements Shape, Named {', 'Named', TYPE],
      ['class Pair<K, V> extends Base<K> implements Keyed<K, V> {', 'implements', KD],
      ['extension<z : Z is struct Size> implements Ordered<struct Size> {', 'extension', KD],
      ['extension<z : Z is struct Size> implements Ordered<struct Size> {', 'implements', KD],
      ['extension<z : Z is struct Size> implements Ordered<struct Size> {', 'Ordered', PARENT],
      ['    transient var cache : T', 'transient', 'keyword.other.modifier.kq'],
    ]);
  });

  test('the contextual words are names elsewhere (spec 1.3 rules 3 to 5, 15.1 rule 2)', async () => {
    await expectScopes([
      ['var interface = 1', 'interface', 'variable.other.property.kq'],
      ['interface = 2', 'interface', '-'],
      ['var partial = implements + exclusive', 'implements', '-'],
      ['var partial = implements + exclusive', 'exclusive', '-'],
      ['var signal = emit + handles', 'emit', '-'],
      ['var signal = emit + handles', 'handles', '-'],
      ['total = subscribe(actor)', 'subscribe', FN],
      ['partial struct P {', 'partial', '-'],
    ]);
    const keywords = JSON.stringify(repository.keywords);
    for (const word of ['partial', 'interface', 'implements', 'exclusive', 'transient', 'signal', 'emit', 'subscribe', 'unsubscribe', 'handles']) {
      assert.doesNotMatch(keywords, new RegExp(`\\b${word}\\b`), word);
    }
    assert.strictEqual(expanded('Partial Class'), 'partial class Name {\n    $0\n}');
  });

  test('functions: an explicit implementation, an operator, the constraints (spec 15.3 rules 6 and 9, 15.9, 15.10, 3.10)', async () => {
    await expectScopes([
      ['    fn cart_api.v2.CartApi.total() -> float64 {', 'total', FN],
      ['    fn cart_api.v2.CartApi.total() -> float64 {', 'cart_api.v2.CartApi.', TYPE],
      ['    fn Ordered<Weight>.rank(other : Weight) -> int32 {', 'rank', FN],
      ['    override fn CartApi.total() -> float64 {', 'total', FN],
      ['        return super.CartApi.total()', 'CartApi', TYPE],
      ['        return super.CartApi.total()', 'total', FN],
      ['    operator < (other : T) -> bool', 'operator', KD],
      ['    operator < (other : T) -> bool', '<', 'entity.name.function.operator.kq'],
      ['    operator [] (i : int32) -> T', '[]', 'entity.name.function.operator.kq'],
      ['fn max<T isfrom Ordered<T>>(items : array<T>) -> T {', 'max', FN],
      ['fn max<T isfrom Ordered<T>>(items : array<T>) -> T {', 'isfrom', KX],
      ['fn find<I is actor interface>(name : string) -> I {', 'actor', KD],
      ['fn find<I is actor interface>(name : string) -> I {', 'interface', KD],
      ['fn keep<T is not exclusive>(v : T) {', 'not', KX],
      ['fn keep<T is not exclusive>(v : T) {', 'exclusive', KD],
    ]);
  });

  test('actors: within, replyto, the signals (spec 11.3 rule 7, 11.8, 11.13)', async () => {
    await expectScopes([
      ['    var r = await a.m() within 500', 'within', KC],
      ['    async a.m(x) within 500 replyto self.k', 'within', KC],
      ['    async a.m(x) within 500 replyto self.k', 'replyto', KC],
      ['    signal trackChanged(track : string)', 'signal', KD],
      ['    signal trackChanged(track : string)', 'trackChanged', FN],
      ['    emit trackChanged(track)', 'emit', KC],
      ['    emit CartApi.changed(n)', 'emit', KC],
      ['    subscribe p.trackChanged', 'subscribe', KC],
      ['    subscribe PlayerApi.trackChanged from "name:player"', 'from', KC],
      ['    unsubscribe self.trackChanged', 'unsubscribe', KC],
      ['    fn show(track : string) handles PlayerApi.trackChanged var {', 'handles', KD],
      ['    fn show(track : string) handles PlayerApi.trackChanged var {', 'show', FN],
    ]);
  });

  test('the small syntax: compound assignments, ..=, exponents, labels, catch of several classes (spec 1.4, 2, 5.8, 6.6)', async () => {
    const ASSIGN = 'keyword.operator.assignment.kq';
    const LABEL = 'entity.name.label.kq';
    await expectScopes([
      ['    x *= 2', '*=', ASSIGN],
      ['    x <<= 2', '<<=', ASSIGN],
      ['    x >>= n', '>>=', ASSIGN],
      ['    x |= mask', '|=', ASSIGN],
      ['    x ^= mask', '^=', ASSIGN],
      ['    var y = x << 2', '<<', 'keyword.operator.bitwise.kq'],
      ['    if x <= y {', '<=', 'keyword.operator.comparison.kq'],
      ['    if x == y {', '==', 'keyword.operator.comparison.kq'],
      ['    for i in 1..=10 {', '..=', 'keyword.operator.range.kq'],
      ['    val big = 1_000_000', '1_000_000', 'constant.numeric.decimal.kq'],
      ['    val e = 1e9', '1e9', 'constant.numeric.float.kq'],
      ['    val f = 2.5e-3', '2.5e-3', 'constant.numeric.float.kq'],
      ['    val g = 6.022_140e23', '6.022_140e23', 'constant.numeric.float.kq'],
      ['    outer: for row in rows {', 'outer', LABEL],
      ['    outer: for row in rows {', 'for', KC],
      ['    scan: while true {', 'scan', LABEL],
      ['            break outer', 'outer', LABEL],
      ['            continue outer', 'continue', KC],
      ['            continue outer', 'outer', LABEL],
      ['    var total : int32 = 0', 'int32', 'storage.type.primitive.kq'],
      ['    } catch (e : IOException | ParseException) {', 'IOException', TYPE],
      ['    } catch (e : IOException | ParseException) {', 'ParseException', TYPE],
    ]);
  });

  test('operators of a class, abstract, frozen values, @effect (spec 8.9, 8.16, 15.10, guide 47.3, 139)', async () => {
    const OP = 'entity.name.function.operator.kq';
    const MOD = 'keyword.other.modifier.kq';
    const FROZEN = 'storage.modifier.frozen.kq';
    await expectScopes([
      ['    operator string () -> string {', 'string#0', OP],
      ['    operator []= (i : int32, v : T) var {', '[]=', OP],
      ['    operator ~ () -> Bits {', '~', OP],
      ['    operator >> (n : int32) -> Bits {', '>>', OP],
      ['export abstract class Shape {', 'abstract', MOD],
      ['export abstract class Shape {', 'Shape', CLASS],
      ['abstract actor class Worker extends Actor {', 'actor', KD],
      ['    abstract fn area() -> float64', 'abstract', MOD],
      ['    abstract fn area() -> float64', 'area', FN],
      ['var abstract = 1', 'abstract', 'variable.other.property.kq'],
      ['val routes : frozen map<string, Route> = freeze build()', 'frozen', FROZEN],
      ['val routes : frozen map<string, Route> = freeze build()', 'map', 'storage.type.composite.kq'],
      ['val routes : frozen map<string, Route> = freeze build()', 'freeze', KX],
      ['fn route(t : frozen Table) -> int32 {', 'frozen', FROZEN],
      ['    /# Reads the cart. @effect read-only may-repeat #/', '@effect', 'storage.type.class.doc.kq'],
      ['    /# Reads the cart. @effect read-only may-repeat #/', 'read-only may-repeat', 'constant.language.effect.kq'],
      ['    /# @param who the name #/', '@param', 'storage.type.class.doc.kq'],
    ]);
  });

  test('using, destructuring, sum types and the patterns of a match (spec 3.8, 4.6, 6.4, 6.5, 6.7)', async () => {
    const VAR = 'variable.other.property.kq';
    const TYPE = 'entity.name.type.kq';
    const FIELD = 'punctuation.separator.key-value.kq';
    await expectScopes([
      ['    using (f = open("a"), g = open("b")) {', 'using', 'keyword.control.using.kq'],
      ['    val using = 3', 'using', VAR],
      ['abstract exclusive partial class Pool {', 'abstract', 'keyword.other.modifier.kq'],
      ['    val (a, b) = pair()', 'a', VAR],
      ['    val (a, b) = pair()', 'b', VAR],
      ['    var (x : int32, _, (y, z)) = t', 'int32', TYPE],
      ['    var (x : int32, _, (y, z)) = t', '_', 'variable.language.discard.kq'],
      ['    var (x : int32, _, (y, z)) = t', 'z', VAR],
      ['    val { left, right } = p', 'right', VAR],
      ['    for val (k, v) in m {', 'v', VAR],
      ['    for val (k, v) in m {', 'in', 'keyword.control.kq'],
      ['typedef Shape variant<struct Circle { r : float64 }, struct Empty { }>', 'Circle', TYPE],
      ['    val s = Shape.Circle { r: 2.0 }', 'Circle', TYPE],
      ['    val s = Shape.Circle { r: 2.0 }', 'r', VAR],
      ['    val s = Shape.Circle { r: 2.0 }', ':', FIELD],
      ['        Shape.Circle { r: unit } if unit > 0.0: 1.0', 'unit', '-'],
      ['        Shape.Circle { r: unit } if unit > 0.0: 1.0', 'if', 'keyword.control.kq'],
      ['        { x: 0, y: y }: print(y)', 'y#1', '-'],
      ['    var p : Point = Point { x: a }', 'a', '-'],
      ['    var p : Point = Point { x: a }', 'Point#1', TYPE],
      ['    return Box<int32> { v: n }', 'n', '-'],
      ['    f(Point { x: a, y: b })', 'b', '-'],
      ['struct Point { x : int32, y : point_t }', 'point_t', TYPE],
      ['        { x: 0, y: y }: print(y)', 'print', FN],
      ['        _: throw Error("x")', 'throw', 'keyword.control.kq'],
      ['        Color.Red: print("r")', 'print', FN],
      ['        is int32: print("i")', 'int32', TYPE],
      ['        isfrom Base: print("b")', 'Base', TYPE],
      ['    if x is Box<int32> and y isfrom Base {', 'Box<int32>', TYPE],
      ['    val area = match (s) {', 'match', 'keyword.control.kq'],
    ]);
  });

  test('?. and ??, try as a value, generic typedefs, lambdas without types (spec 3.8, 5, 7)', async () => {
    await expectScopes([
      ['    val n = user?.name ?? "anon"', '??', 'keyword.operator.null-coalescing.kq'],
      ['    val n = user?.name ?? "anon"', 'name', 'variable.other.property.kq'],
      ['    log?.close()', 'close', FN],
      ['    val c = a?.b?.count() ?? 0', '?.#0', '-'],
      ['    val c = a?.b?.count() ?? 0', '?.#1', 'punctuation.accessor.optional.kq'],
      ['    val c = a?.b?.count() ?? 0', 'count', FN],
      ['    val v = try parse(s) catch (e : ParseError) 0 catch (e : Exception) -1', 'try', 'keyword.control.kq'],
      ['    val v = try parse(s) catch (e : ParseError) 0 catch (e : Exception) -1', 'catch#1', 'keyword.control.kq'],
      ['    val v = try parse(s) catch (e : ParseError) 0 catch (e : Exception) -1', 'ParseError', 'entity.name.type.kq'],
      ['    return try port(s) catch (e : Exception) 8080', '8080', 'constant.numeric.decimal.kq'],
      ['typedef Result<T> variant<struct Ok { value : T }, struct Err { message : string }>', 'Result', 'entity.name.type.class.kq'],
      ['typedef Result<T> variant<struct Ok { value : T }, struct Err { message : string }>', 'Ok', 'entity.name.type.kq'],
      ['typealias Pair<T> tuple<T, T>', 'Pair', 'entity.name.type.class.kq'],
      ['    val r = Result<int32>.Ok { value: n }', 'Ok', 'entity.name.type.kq'],
      ['    val r = Result<int32>.Ok { value: n }', 'int32', 'storage.type.primitive.kq'],
      ['    val r = Result<int32>.Ok { value: n }', 'n', '-'],
      ['    val o : Result<int32>.Ok = { value: m }', 'm', '-'],
      ['    val big = xs.filter(| x | { x > 2 })', 'x#0', 'variable.parameter.kq'],
      ['    val big = xs.filter(| x | { x > 2 })', '|#1', 'punctuation.definition.parameters.end.kq'],
      ['    val total = xs.reduce(0, | acc, x | { acc + x })', 'acc', 'variable.parameter.kq'],
      ['    val pick : fn(int32, int32) -> int32 = | a, b | {', 'b', 'variable.parameter.kq'],
      ['    val labels = xs.transform(| x | -> string {', 'string', 'entity.name.type.kq'],
      ['    return | x | { x + n }', 'x#0', 'variable.parameter.kq'],
      ['    val f = |x : int32, y : array<int32>| -> int32 { return x }', 'y', 'variable.parameter.kq'],
      ['    val g = | _, y | { y }', '_', 'variable.language.discard.kq'],
      ['    val m = a | b', '|', 'keyword.operator.bitwise.kq'],
    ]);
  });

  test('the snippets of interfaces, signals and reply calls compile and run together', function () {
    this.timeout(60000);
    const toolchain = resolveToolchain();
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-snippets-')));
    const at = (n: number, name: string) => expanded(name).split('\n').map(l => (l ? ' '.repeat(n) + l : l)).join('\n');
    try {
      const source = ['program snippets_lot', '', 'import io', 'import os.signal', '',
        expanded('Interface'), '', expanded('Class Implements'), '', expanded('Exclusive Class'), '', expanded('Actor Interface'), '',
        'actor class Source extends Actor implements Greeter {', at(4, 'Signal'), '',
        '    fn greet(who: string) -> string {', '        return who', '    }', '',
        '    fn bump(value: int32) var {', at(8, 'Emit'), '    }', '',
        '    fn getValue() -> int32 {', '        return 2', '    }', '}', '',
        expanded('Partial Actor Class'), '',
        'actor class Listener extends Actor {',
        '    fn watch(source: Source) var {', at(8, 'Subscribe'), at(8, 'Unsubscribe'), at(8, 'Subscribe'), '    }', '',
        '    fn watchNamed() var {', at(8, 'Subscribe By Name'), '    }', '',
        at(4, 'Signal Handler'), '',
        '    fn ask(actor: Source) {', at(8, 'Reply Call'), '    }', '',
        at(4, 'Reply Handler'), '',
        '    fn later(atMs: int64) var {', at(8, 'Schedule At'), '    }', '',
        at(4, 'OS Signal Handler'), '}', '',
        'fn main() -> int32 {',
        '    var actor = spawn<Source>(name: "source")', '    val listener = spawn<Listener>()',
        '    await listener.watch(actor)', '    await listener.watchNamed()', '    await actor.bump(1)', '    await listener.ask(actor)',
        at(4, 'Await Within'), '    val shape: Shape = Square()', at(4, 'OS Signal Notify'),
        // the reply is 2 and the area 0: the program exits with 0
        '    return result - 2 + shape.area()', '}', ''].join('\n');
      fs.writeFileSync(path.join(dir, 'snippets.kq'), source);
      cp.execFileSync(toolPath(toolchain, 'kqc'), [kqxOption(toolPath(toolchain, 'kqc'), toolchain.env), 'snippets', '-d', dir, 'snippets.kq'], { cwd: dir, env: toolchain.env, stdio: 'pipe' });
      cp.execFileSync(toolPath(toolchain, 'kqvm'), [path.join(dir, 'snippets.kqx')], { env: toolchain.env, stdio: 'pipe', timeout: 30000 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the snippets of a sum type, its match and using compile and run together', function () {
    this.timeout(60000);
    const toolchain = resolveToolchain();
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-snippets-')));
    const at = (n: number, name: string) => expanded(name).split('\n').map(l => (l ? ' '.repeat(n) + l : l)).join('\n');
    try {
      const source = ['program snippets_forms', '', expanded('Sum Type'), '',
        'class Resource implements Closeable {', '    fn init() {}', '    fn close() {}', '}', '',
        'fn area(shape : Shape) -> float64 {', at(4, 'Match Sum Type'), '}', '',
        'fn main() -> int32 {', at(4, 'Using'),
        // the circle's radius is 2: the program exits with 0
        '    return cast<int32>(area(Shape.Circle { r: 2.0 })) - 2', '}', ''].join('\n');
      fs.writeFileSync(path.join(dir, 'snippets.kq'), source);
      cp.execFileSync(toolPath(toolchain, 'kqc'), [kqxOption(toolPath(toolchain, 'kqc'), toolchain.env), 'snippets', '-d', dir, 'snippets.kq'], { cwd: dir, env: toolchain.env, stdio: 'pipe' });
      cp.execFileSync(toolPath(toolchain, 'kqvm'), [path.join(dir, 'snippets.kqx')], { env: toolchain.env, stdio: 'pipe', timeout: 30000 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the actor snippets compile and run together', function () {
    this.timeout(60000);
    const toolchain = resolveToolchain();
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-snippets-')));
    try {
      const source = ['program snippets', '', expanded('Actor Class'), '', 'fn main() -> int32 {',
        expanded('Spawn Actor'),
        'actor.increment(2)',
        expanded('Await Message'),
        expanded('Async Message'),
        expanded('Await Future'),
        'var one = async actor.getValue()',
        'var two = async actor.getValue()',
        'var futures : array<future<int32>> = [one, two]',
        expanded('Await All Responses'),
        'var three = async actor.getValue()',
        'futures = [three]',
        expanded('Await First Response'),
        'return result + value + results[1] + first - 8', '}', ''].join('\n');
      fs.writeFileSync(path.join(dir, 'snippets.kq'), source);
      cp.execFileSync(toolPath(toolchain, 'kqc'), [kqxOption(toolPath(toolchain, 'kqc'), toolchain.env), 'snippets', '-d', dir, 'snippets.kq'], { cwd: dir, env: toolchain.env, stdio: 'pipe' });
      // Each await gives the 2 of the counter: the program exits with 0.
      cp.execFileSync(toolPath(toolchain, 'kqvm'), [path.join(dir, 'snippets.kqx')], { env: toolchain.env, stdio: 'pipe' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

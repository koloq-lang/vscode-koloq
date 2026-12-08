// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/** The words of NXA (the NXA guide, 2.5 and appendix C.1): reserved words, types, directives. */
export const primitives = [
  'int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64',
  'float32', 'float64', 'bool', 'char', 'wchar', 'string', 'ptr', 'actor', 'future',
];

/** What a type can be built with in `.type` (appendix C.3). */
export const typeKeywords = [...primitives, 'float', 'struct', 'class', 'interface', 'tuple', 'enum', 'variant', 'array', 'fn', 'iter'];

export const keywords = [
  ...typeKeywords, 'true', 'false', 'null', 'extends', 'public', 'private', 'protected', 'virtual', 'static',
  'forward', 'block', 'extern', 'export', 'required', 'native', 'implements', 'transient', 'signal', 'exclusive',
];

/** The directives, each with what it does (appendix B). */
export const directives: Record<string, string> = {
  '.export': 'exports a function, a global or a type: `.export [required] name`',
  '.extern': 'a symbol of another unit, `.extern [native] name fn | data | label`, or a type, `.extern T type [kind]` (`struct`, `enum`, `class`, `actor class`, `interface`, `actor interface`, or an alias written in place); then what it depends on: `from <library> [<package> <version>] [optional] [= 0x<fingerprint>] {, <member> = 0x<fingerprint>}`',
  '.package': 'the package of the compatibility section: `.package <name> <version>`',
  '.type': 'the type declarations',
  '.data': 'the globals with an initial value',
  '.bss': 'the globals without an initial value',
  '.text': 'the functions; in a function or a block, its body',
  '.fn': 'a function: `.fn name(p : T, …) [-> T] [handles Type.signal, …]`, then `.local`, `.frame`, `.text`, its body, `.end`',
  '.local': 'the locals of a function or a block, one `name : type [at r<k>]` per line',
  '.frame': 'a frame larger than computed: `.frame N`',
  '.block': 'a scope with its own locals: `.block name`, `.local`, `.text`, its body, `.end`',
  '.end': 'closes a `.fn` or a `.block`',
};

// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import { generatedInstructions, typedOpcodes } from '../instructions.generated';

export type { InstructionDefinition, TypedOpcode } from '../instructionTypes';

/**
 * The NXA instructions, by the assembler's mnemonic, and the VM's operations, by typed
 * name (`instructions.generated.ts`, `scripts/gen_nxa_instructions.sh`).
 */
export const instructions = generatedInstructions;
export const instructionMap = new Map(instructions.map(instruction => [instruction.name, instruction]));
export const typedOpcodeMap = new Map(typedOpcodes.map(op => [op.name, op]));

/** What an operand letter of the opcode table stands for (doc/format/opcodes.md). */
export const operandLetters: Record<string, string> = {
  s: 'a slot of the frame',
  k: 'a signed 8-bit constant',
  K: "an index into the function's constants",
  f: 'a function',
  m: 'a method',
  N: 'a native',
  g: 'a global',
  F: 'a field',
  t: 'a type',
  J: 'a jump offset',
  n: 'a count',
  T: 'a try region',
  i: 'an import',
  sBx: 'a signed 16-bit immediate',
};

/** What an operand name of an NXA form stands for (the guide's appendix A). */
export const operandNames: Record<string, string> = {
  d: 'the destination slot',
  a: 'a source slot',
  b: 'a source slot',
  s: 'a slot',
  k: 'a constant from -128 to 127',
  imm: 'an immediate: a number, a string, a char, true, false, null',
  T: 'a type',
  t: 'a slot holding a type',
  f: 'a function',
  'C.m': 'a method: Class.method',
  native: 'a native function (.extern native)',
  n: 'a count of arguments, in d+1 … d+n',
  label: 'a label of the function',
  '[g]': 'a global',
  '[p.x]': 'the field x of the slot p',
  i: 'an index',
  v: 'a value',
  m: 'a map',
  c: 'a char',
  from: 'the first index',
  to: 'the index after the last',
  h: 'a handler label',
  name: 'a timer name',
};

/** The mnemonics that take a label: the jumps and `try`. */
export function takesLabel(mnemonic: string): boolean {
  return /^j/.test(mnemonic) || mnemonic === 'try';
}

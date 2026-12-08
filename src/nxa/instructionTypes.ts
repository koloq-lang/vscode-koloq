// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/** An NXA instruction, by the assembler's mnemonic (`add`), and the VM operations it is written as. */
export interface InstructionDefinition {
  /** the mnemonic, lower case, as the assembler reads it */
  name: string;
  /** its forms in NXA (`add d, a, b`, `add d, a, k`), from the NXA guide's appendix A */
  syntaxes: string[];
  /** the numbers of operands it takes; empty when any (`try`) */
  operandCounts: number[];
  variadic?: boolean;
  /** the typed operations the assembler chooses from (`ADDI`, `ADDL`, `ADDF`...) */
  typed: string[];
  /** the family of the opcode table (`Integer arithmetic, int32`) */
  group: string;
  /** what the assembler does with it beyond the table (`gt`: turned into `lt`) */
  note?: string;
}

/** An operation of the VM, by its typed name: what `kqdis` and the debugger show. */
export interface TypedOpcode {
  opcode: number;
  name: string;
  /** the word's form: iABC, iABk, iABx, iAsBx, iAx */
  form: string;
  /** one letter per operand (`s s k`), see `operandLetters` */
  operands: string;
  /** how it is written in NXA; empty when the assembler does not write it */
  nxa: string[];
  effect: string;
  group: string;
}

// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * What a `.kqa` file — the disassembly `kqdis` writes — holds beyond the KQA
 * source it is: the `; <file>:<line>` marks `kqdis -s` puts before the instructions of each
 * source line (the line itself follows, commented). Its functions, blocks, labels, globals
 * and types are KQA's (`src/kqa/utils/documentParser.ts`).
 */
export interface KqdisSourceMark {
  /** The source file, as the debug data names it (relative to its package's sources). */
  file: string;
  /** Its line, 1-based. */
  sourceLine: number;
  /** The mark's line in the `.kqa`, and the last line of the instructions it covers. */
  line: number;
  end: number;
}

export interface KqdisModel {
  marks: KqdisSourceMark[];
}

const MARK = /^\s*;\s*(\S+\.kq):(\d+)\s*$/;
/** What ends the instructions of a mark: another mark, the end of a function or a block, a new one. */
const CLOSES = /^\s*\.(?:end|fn|block)\b/;

export function parseKqdis(text: string): KqdisModel {
  const lines = text.split(/\r?\n/);
  const model: KqdisModel = { marks: [] };
  let mark: KqdisSourceMark | undefined;
  const close = (at: number) => {
    if (mark) {
      mark.end = Math.max(mark.line, at);
      model.marks.push(mark);
      mark = undefined;
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const m = MARK.exec(lines[i]);
    if (m) {
      close(i - 1);
      mark = { file: m[1], sourceLine: Number(m[2]), line: i, end: i };
    } else if (CLOSES.test(lines[i])) {
      close(i - 1);
    }
  }
  close(lines.length - 1);
  return model;
}

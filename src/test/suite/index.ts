// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as fs from 'fs';
import Mocha = require('mocha');

/**
 * Runs every `*.test.js` of this directory in the extension host; with
 * `KQ_TEST_ONLY=<prefix>`, only the files whose name begins with it (`storeImports`).
 */
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 180000 });
  const only = process.env.KQ_TEST_ONLY ?? '';
  for (const file of fs.readdirSync(__dirname).sort()) {
    if (file.endsWith('.test.js') && file.startsWith(only)) {
      mocha.addFile(path.join(__dirname, file));
    }
  }
  return new Promise((resolve, reject) => {
    mocha.run(failures => failures > 0 ? reject(new Error(`${failures} test(s) failed`)) : resolve());
  });
}

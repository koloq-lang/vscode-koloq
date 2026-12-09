#!/usr/bin/env node
// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/*
 * Writes LICENSE.txt, both licenses in one file, for the .vsix only (vscode:prepublish):
 * vsce takes a LICENSE file as the Marketplace's license, and the repository keeps the
 * two texts apart (LICENSE-MIT, LICENSE-APACHE), as each is recognised alone.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/\s+$/, '') + '\n';
const rule = '\n' + '='.repeat(80) + '\n\n';
const text =
  'The Koloq extension for Visual Studio Code is part of Koloq\n' +
  '(https://koloq.org). It is licensed under either of\n\n' +
  '  * the MIT license, or\n' +
  '  * the Apache License, Version 2.0,\n\n' +
  'at your option. Both texts follow. Copyright (c) 2026 Koloq contributors.\n' +
  rule + read('LICENSE-MIT') + rule + read('LICENSE-APACHE');
fs.writeFileSync(path.join(root, 'LICENSE.txt'), text);

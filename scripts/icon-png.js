#!/usr/bin/env node
// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/*
 * Writes icons/koloq-icon.png, the extension's icon on the Marketplace (`icon` in
 * package.json): icons/koloq-icon.svg, the application icon of the website
 * (koloq-lang/website, public/brand/koloq_app_icon.svg), drawn at 256x256 by the installed
 * Google Chrome, its corners transparent.
 * Usage: node scripts/icon-png.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const SIZE = 256;
const icons = path.join(__dirname, '..', 'icons');

async function main() {
  const svg = fs.readFileSync(path.join(icons, 'koloq-icon.svg'), 'utf8')
    .replace(/ width="[^"]*" height="[^"]*"/, ` width="${SIZE}" height="${SIZE}"`);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page.screenshot({
      path: path.join(icons, 'koloq-icon.png'),
      omitBackground: true,
      clip: { x: 0, y: 0, width: SIZE, height: SIZE }
    });
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error(`icon-png: ${err.stack || err}`);
  process.exit(1);
});

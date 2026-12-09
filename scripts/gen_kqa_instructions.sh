#!/bin/bash
# Copyright (c) 2026 Koloq contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
# Regenerates src/kqa/instructions.generated.ts from the toolchain's documentation of the
# instructions (doc/format/opcodes.md, the KQA guide's appendices A and B): see
# scripts/gen_kqa_instructions.js.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
node "$here/gen_kqa_instructions.js" "${KOLOQ_TREE:?set KOLOQ_TREE to a Koloq checkout}"

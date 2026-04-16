/**
 * validate.js
 *
 * Validates all token cross-references after transform.js runs.
 * Checks that every {dotted.path} alias points to a token that exists.
 *
 * Rules:
 *   semantics.light  → must reference primitives
 *   semantics.dark   → must reference primitives
 *   components       → must reference semantics (both modes) or primitives
 *
 * Exits with code 1 if any reference is broken — fails the CI build.
 */

import fs from 'fs';

const DIR = './tokens';

// ─── Load ─────────────────────────────────────────────────────────────────────

const files = {
  primitives:     JSON.parse(fs.readFileSync(`${DIR}/primitives.json`,      'utf8')),
  semanticsLight: JSON.parse(fs.readFileSync(`${DIR}/semantics.light.json`, 'utf8')),
  semanticsDark:  JSON.parse(fs.readFileSync(`${DIR}/semantics.dark.json`,  'utf8')),
  components:     JSON.parse(fs.readFileSync(`${DIR}/components.json`,      'utf8')),
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Collect all resolvable token paths from a nested token tree. */
function collectPaths(obj, prefix = '') {
  const paths = new Set();
  for (const [key, val] of Object.entries(obj)) {
    if (key.startsWith('$')) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && '$value' in val) {
      paths.add(path);
    } else if (val && typeof val === 'object') {
      for (const p of collectPaths(val, path)) paths.add(p);
    }
  }
  return paths;
}

/** Collect all {reference} strings from a nested token tree. */
function collectRefs(obj) {
  const refs = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === '$value' && typeof v === 'string' && v.startsWith('{') && v.endsWith('}')) {
        refs.push(v.slice(1, -1));
      } else if (typeof v === 'object') {
        walk(v);
      }
    }
  }
  walk(obj);
  return refs;
}

// ─── Build path sets ──────────────────────────────────────────────────────────

const primPaths = collectPaths(files.primitives);
const semLPaths = collectPaths(files.semanticsLight);
const semDPaths = collectPaths(files.semanticsDark);

// ─── Validate ─────────────────────────────────────────────────────────────────

let errors = 0;
let checked = 0;

function check(ref, source, knownPaths) {
  checked++;
  if (!knownPaths.has(ref)) {
    console.error(`  ✗  ${source}: {${ref}} — not found`);
    errors++;
  }
}

console.log('Validating token references…\n');

// Semantics → primitives
for (const ref of collectRefs(files.semanticsLight)) {
  check(ref, 'semantics.light', primPaths);
}
for (const ref of collectRefs(files.semanticsDark)) {
  check(ref, 'semantics.dark', primPaths);
}

// Components → semantics (both modes) or primitives
for (const ref of collectRefs(files.components)) {
  if (ref.startsWith('semantic.')) {
    check(ref, 'components → semantics.light', semLPaths);
    check(ref, 'components → semantics.dark',  semDPaths);
  } else {
    check(ref, 'components → primitives', primPaths);
  }
}

// ─── Result ───────────────────────────────────────────────────────────────────

if (errors > 0) {
  console.error(`\n✗  Validation failed: ${errors} broken reference(s) across ${checked} checked.`);
  console.error('   Fix the references in variables.json before building.\n');
  process.exit(1);
} else {
  console.log(`✓  All ${checked} references valid.\n`);
}

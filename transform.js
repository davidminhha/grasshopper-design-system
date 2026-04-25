/**
 * transform.js
 *
 * Converts the raw Figma Variables2JSON export (variables.json)
 * into W3C Design Token format (tokens/*.json).
 *
 * W3C spec: https://design-tokens.github.io/community-group/format/
 * Key rules:
 *   - $value  instead of value
 *   - $type   instead of type
 *   - $description for optional notes
 *   - References use {dotted.path} syntax
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const raw       = JSON.parse(fs.readFileSync(path.join(__dirname, 'variables.json'), 'utf8'));
const OUT_DIR   = path.join(__dirname, 'tokens');

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

// ─── Utilities ────────────────────────────────────────────────────────────────

function set(obj, keys, value) {
  let node = obj;
  keys.slice(0, -1).forEach(k => {
    if (!node[k] || typeof node[k] !== 'object') node[k] = {};
    node = node[k];
  });
  node[keys[keys.length - 1]] = value;
}

// Map Figma types → W3C types
function w3cType(figmaType, name) {
  if (figmaType === 'color')      return 'color';
  if (figmaType === 'typography') return 'typography';
  if (figmaType === 'number')     return 'dimension';
  if (figmaType === 'string') {
    if (name.startsWith('font-family')) return 'fontFamily';
    if (name.startsWith('font-weight')) return 'fontWeight';
    return 'string';
  }
  return figmaType;
}

// Map Figma font weight strings → numeric W3C values
const FONT_WEIGHT = { 'Regular': 400, 'Medium': 500, 'Semi Bold': 600, 'SemiBold': 600, 'Bold': 700 };

// Format a raw value according to its W3C type
function w3cValue(value, figmaType, name) {
  if (figmaType === 'number') return `${value}px`;   // W3C dimensions include unit
  if (figmaType === 'string' && name.startsWith('font-weight')) {
    return FONT_WEIGHT[value] ?? value;              // numeric font weight
  }
  return value;
}

// Sanitize a key so it produces a valid CSS custom property name (no spaces)
const sanitize = s => s.replace(/\s+/g, '-');

// Figma primitive name → SD/W3C nested key path
function primToPath(name, type) {
  const parts = name.split('/').map(sanitize);
  const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  if (type === 'color') {
    return parts[0] === 'foundation' ? ['color', parts[1]] : ['color', ...parts];
  }
  if (type === 'number') {
    if (parts[0] === 'scale') return ['scale', `s${parts[1]}`];
    return [camel(parts[0]), ...parts.slice(1)];
  }
  if (type === 'string') {
    return [camel(parts[0]), ...parts.slice(1)];
  }
  return parts;
}

// Figma alias object → W3C {dotted.path} reference string
function aliasToRef(alias, type) {
  const { collection, name } = alias;
  const parts = name.split('/').map(sanitize);
  const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  if (collection === 'primitives') {
    if (type === 'color') {
      return parts[0] === 'foundation'
        ? `{color.${parts[1]}}`
        : `{color.${parts.join('.')}}`;
    }
    if (type === 'number') {
      if (parts[0] === 'scale') return `{scale.s${parts[1]}}`;
      return `{${camel(parts[0])}.${parts.slice(1).join('.')}}`;
    }
  }
  if (collection === 'semantics') {
    return `{semantic.${parts.join('.')}}`;
  }
  return name;
}

// ─── 1. Primitives ────────────────────────────────────────────────────────────

const primitives = {};
const primCol    = raw.collections.find(c => c.name === 'primitives');
if (!primCol) throw new Error('Collection "primitives" not found in variables.json');

primCol.modes[0].variables.forEach(v => {
  const sdPath = primToPath(v.name, v.type);
  set(primitives, sdPath, {
    $value: w3cValue(v.value, v.type, v.name),
    $type:  w3cType(v.type, v.name),
  });
});

// ─── 2. Semantics (light + dark) ─────────────────────────────────────────────

/**
 * Developer-intent descriptions for every semantic token.
 * Explains the purpose and correct usage context — not just what it is,
 * but when and why a developer should reach for it.
 */
const SEMANTIC_DESCRIPTIONS = {
  // ── Content / Text ──────────────────────────────────────────────────────────
  'content/text/heading':         'Primary heading text. Use for page titles, section headers, and any maximum-emphasis copy.',
  'content/text/body':            'Default body text. Use for paragraphs, labels, and general content.',
  'content/text/caption':         'Reduced-emphasis text. Use for helper text, timestamps, and secondary labels.',
  'content/text/placeholder':     'Placeholder text inside empty inputs. Do not use for body copy — fails AAA on raised surfaces.',
  'content/text/link':            'Interactive link text. Always pair with underline; color alone is insufficient for accessibility.',
  'content/text/link-hover':      'Hovered link text. Hover state is communicated by underline — color change is supplementary.',
  'content/text/on-brand':        'Text placed directly on brand-colored (green) surfaces.',
  'content/text/on-brand-subtle': 'Text placed on the subtle brand background (brand-subtle surface).',
  'content/text/on-accent':       'Text on accent surfaces. Guaranteed readable against surface/bg/accent.',
  'content/text/inverse':         'Text used on inverted (dark-on-light or light-on-dark) surfaces.',
  // ── Content / Icon ──────────────────────────────────────────────────────────
  'content/icon/default':         'Default icon fill. Use for standard UI icons alongside body text.',
  'content/icon/strong':          'Maximum-emphasis icon. Use for icons that must match heading-level contrast.',
  'content/icon/muted':           'Reduced-emphasis icon. Use for decorative or secondary icons.',
  'content/icon/subtle':          'Lowest-emphasis icon. Use for disabled-adjacent or non-interactive indicators.',
  'content/icon/on-brand':        'Icon placed on brand-colored (green) surfaces.',
  'content/icon/on-brand-subtle': 'Icon placed on the subtle brand background.',
  'content/icon/on-accent':       'Icon on accent surfaces.',
  'content/icon/inverse':         'Icon on inverted surfaces.',
  // ── Surface / Background ────────────────────────────────────────────────────
  'surface/bg/default':           'Root canvas background. Apply to the base layer of every view or screen.',
  'surface/bg/raised':            'Raised surface background. Use for cards, dropdowns, tooltips, and elevated containers.',
  'surface/bg/sunken':            'Recessed surface background. Use for inputs, code blocks, sidebars, and inset sections.',
  'surface/bg/brand':             'Brand-green background. Use sparingly — hero sections, marketing moments, or brand callouts.',
  'surface/bg/brand-subtle':      'Subtle brand tint. Use for secondary brand accents or light-touch brand backgrounds.',
  'surface/bg/overlay':           'Modal scrim overlay. Apply behind dialogs, drawers, and fullscreen overlays.',
  'surface/bg/accent':            'Accent surface background. Used for high-contrast callout blocks.',
  // ── Surface / Border ────────────────────────────────────────────────────────
  'surface/border/default':       'Default surface border. Matches surface/bg/default — use only when a structural edge is needed.',
  'surface/border/raised':        'Raised surface border. Pair with surface/bg/raised to define card and dropdown edges.',
  'surface/border/sunken':        'Sunken surface border. Pair with surface/bg/sunken for input and inset edges.',
  'surface/border/brand':         'Brand-colored border. Use alongside brand surface backgrounds.',
  'surface/border/brand-subtle':  'Subtle brand border. Use alongside brand-subtle surface backgrounds.',
  'surface/border/accent':        'Accent border. Pair with surface/bg/accent for high-contrast block edges.',
  // ── Primary ─────────────────────────────────────────────────────────────────
  'primary/bg/solid':             'Primary action background (lime 500). Use for CTA buttons and key interactive elements.',
  'primary/bg/solid-hover':       'Hover state of primary action background. Apply on pointer-enter.',
  'primary/text/solid':           'Text on primary solid background. Guarantees 17:1 contrast in both modes.',
  'primary/text/solid-hover':     'Text on hovered primary background.',
  'primary/border/solid':         'Primary action border. Use for outlined primary buttons or focused input rings.',
  'primary/border/solid-hover':   'Hover state of primary action border.',
  'primary/icon/solid':           'Icon placed on primary solid background.',
  'primary/icon/solid-hover':     'Icon on hovered primary solid background.',
  // ── Neutral ─────────────────────────────────────────────────────────────────
  'neutral/bg/solid':             'Neutral action background. Use for secondary buttons and non-branded interactive surfaces.',
  'neutral/bg/solid-hover':       'Hover state of neutral solid background.',
  'neutral/bg/subtle':            'Subtle neutral background. Use for ghost button hover states and low-emphasis containers.',
  'neutral/bg/subtle-hover':      'Hover state of subtle neutral background.',
  'neutral/text/solid':           'Text on neutral solid background.',
  'neutral/text/solid-hover':     'Text on hovered neutral solid background.',
  'neutral/text/subtle':          'Text on subtle neutral background.',
  'neutral/text/subtle-hover':    'Text on hovered subtle neutral background.',
  'neutral/border/solid':         'Neutral solid border. Use for secondary button outlines.',
  'neutral/border/solid-hover':   'Hover state of neutral solid border.',
  'neutral/border/subtle':        'Subtle neutral border. Use for dividers, input borders, and card edges.',
  'neutral/border/subtle-hover':  'Hover state of subtle neutral border.',
  'neutral/icon/solid':           'Icon on neutral solid background.',
  'neutral/icon/solid-hover':     'Icon on hovered neutral solid background.',
  'neutral/icon/subtle':          'Icon on subtle neutral background.',
  'neutral/icon/subtle-hover':    'Icon on hovered subtle neutral background.',
  // ── Status / Error ──────────────────────────────────────────────────────────
  'status/error/bg/solid':        'Error solid background. Use for destructive action buttons and error banners.',
  'status/error/bg/solid-hover':  'Hover state of error solid background.',
  'status/error/bg/subtle':       'Subtle error background. Use for inline error states, form field error fills.',
  'status/error/text/solid':      'Text on error solid background.',
  'status/error/text/subtle':     'Error text on subtle error background. Use for error messages and field-level validation.',
  'status/error/border/solid':    'Error solid border. Use for destructive button outlines.',
  'status/error/icon/solid':      'Icon on error solid background.',
  'status/error/icon/subtle':     'Error icon on subtle error background.',
  // ── Status / Success ────────────────────────────────────────────────────────
  'status/success/bg/solid':      'Success solid background. Use for success banners and confirmation states.',
  'status/success/bg/subtle':     'Subtle success background. Use for inline success states.',
  'status/success/text/solid':    'Text on success solid background.',
  'status/success/text/subtle':   'Success text on subtle background. Use for success messages.',
  'status/success/border/solid':  'Success solid border.',
  'status/success/icon/solid':    'Icon on success solid background.',
  'status/success/icon/subtle':   'Success icon on subtle background.',
  // ── Status / Warning ────────────────────────────────────────────────────────
  'status/warning/bg/solid':      'Warning solid background. Maxes at AA (5.66:1) — yellow physical limit. Avoid for body text.',
  'status/warning/bg/subtle':     'Subtle warning background. Use for warning banners and advisory notices.',
  'status/warning/text/solid':    'Text on warning solid background.',
  'status/warning/text/subtle':   'Warning text on subtle background. Use for advisory messages.',
  'status/warning/border/solid':  'Warning solid border.',
  'status/warning/border/subtle': 'Subtle warning border.',
  'status/warning/icon/solid':    'Icon on warning solid background.',
  'status/warning/icon/subtle':   'Warning icon on subtle background.',
  // ── Status / Info ───────────────────────────────────────────────────────────
  'status/info/bg/solid':         'Informational solid background. Use for info banners.',
  'status/info/bg/subtle':        'Subtle info background. Use for inline informational states.',
  'status/info/text/solid':       'Text on info solid background.',
  'status/info/text/subtle':      'Info text on subtle background.',
  'status/info/border/solid':     'Info solid border.',
  'status/info/icon/solid':       'Icon on info solid background.',
  'status/info/icon/subtle':      'Info icon on subtle background.',
  // ── Disabled ────────────────────────────────────────────────────────────────
  'disabled/bg/solid':            'Disabled solid background. Apply to fully disabled interactive elements.',
  'disabled/bg/subtle':           'Disabled subtle background. Apply to read-only or partially disabled areas.',
  'disabled/border/solid':        'Disabled solid border.',
  'disabled/border/subtle':       'Disabled subtle border.',
  'disabled/text/solid':          'Text on disabled solid background.',
  'disabled/text/subtle':         'Text on disabled subtle background. No hover state exists — disabled elements cannot be hovered.',
  'disabled/icon/solid':          'Icon on disabled solid background.',
  'disabled/icon/subtle':         'Icon on disabled subtle background.',
  // ── Selected ────────────────────────────────────────────────────────────────
  'selected/bg':                  'Selected item background. Use for highlighted rows, active list items, and chosen options.',
  'selected/bg-hover':            'Hover over a selected item. Apply on pointer-enter of an already-selected element.',
  'selected/text':                'Text on selected background.',
  'selected/icon':                'Icon on selected background.',
  'selected/border':              'Selection indicator border (lime 900 light / lime 300 dark). Required — primary/bg/subtle alone is invisible at 1.25:1.',
  // ── Focus ───────────────────────────────────────────────────────────────────
  'focus/ring':                   'Focus ring color. Always use with border-width/md (2px minimum) for WCAG 2.2 compliance.',
  'focus/ring-offset':            'Focus ring offset background. Creates the gap between the element edge and the focus ring.',
  // ── Border radius ───────────────────────────────────────────────────────────
  'border-radius/none':           'Zero border radius. Use for flush, square-cornered elements.',
  'border-radius/sm':             'Small border radius (4px). Use for chips, badges, and tight UI elements.',
  'border-radius/md':             'Medium border radius (8px). Default for buttons, inputs, cards, and modals.',
  'border-radius/lg':             'Large border radius (16px). Use for bottom sheets, large panels, and pill-like containers.',
  // ── Border width ────────────────────────────────────────────────────────────
  'border-width/sm':              'Thin border (1px). Default for card edges, dividers, and input outlines.',
  'border-width/md':              'Standard border (2px). Use for focus rings — minimum width required by WCAG 2.2.',
};

const semCol = raw.collections.find(c => c.name === 'semantics');
if (!semCol) throw new Error('Collection "semantics" not found in variables.json');

function buildSemantics(modeName) {
  const tokens = {};
  const mode   = semCol.modes.find(m => m.name === modeName);
  mode.variables.forEach(v => {
    const $value       = v.isAlias ? aliasToRef(v.value, v.type) : w3cValue(v.value, v.type, v.name);
    const $description = SEMANTIC_DESCRIPTIONS[v.name];
    const token        = { $value, $type: w3cType(v.type, v.name) };
    if ($description) token.$description = $description;
    set(tokens, ['semantic', ...v.name.split('/').map(sanitize)], token);
  });
  return tokens;
}

const semanticsLight = buildSemantics('Light mode');
const semanticsDark  = buildSemantics('Dark mode');

// ─── 3. Component tokens ──────────────────────────────────────────────────────

// Build known paths from both modes so we only include tokens
// whose semantic reference exists in both light AND dark.
function getKnownPaths(tokenObj) {
  const known = new Set();
  function walk(node, path) {
    if (node && typeof node === 'object' && '$value' in node) {
      known.add(path);
    } else if (node && typeof node === 'object') {
      Object.keys(node).forEach(k => walk(node[k], path ? `${path}.${k}` : k));
    }
  }
  walk(tokenObj, '');
  return known;
}

const knownLight     = getKnownPaths(semanticsLight);
const knownDark      = getKnownPaths(semanticsDark);
const knownSemantic  = new Set([...knownLight].filter(p => knownDark.has(p)));
const knownPrimitive = getKnownPaths(primitives);

const components = {};
const compCol    = raw.collections.find(c => c.name === 'component tokens');
if (!compCol) throw new Error('Collection "component tokens" not found in variables.json');
let   skipped    = 0;
const skippedNames = [];

compCol.modes[0].variables.forEach(v => {
  if (v.isAlias) {
    const ref      = aliasToRef(v.value, v.type);
    const refPath  = ref.replace(/[{}]/g, '');
    const knownSet = v.value.collection === 'semantics' ? knownSemantic : knownPrimitive;
    if (!knownSet.has(refPath)) { skipped++; skippedNames.push(v.name); return; }
    set(components, ['component', ...v.name.split('/').map(sanitize)], { $value: ref, $type: w3cType(v.type, v.name) });
  } else {
    set(components, ['component', ...v.name.split('/').map(sanitize)], { $value: w3cValue(v.value, v.type, v.name), $type: w3cType(v.type, v.name) });
  }
});

if (skipped > 0) {
  console.log(`  ⚠  Skipped ${skipped} component token(s) — missing semantic reference in one or both modes:`);
  skippedNames.forEach(name => console.log(`      - ${name}`));
}

// ─── Post-process: hoist $type to group level ────────────────────────────────
// W3C allows $type to be declared once on a parent group and inherited by all
// descendants. This removes the repetition of $type on every leaf token.
//
// Algorithm: walk bottom-up. If all descendants of a node share the same $type,
// set $type on the node and remove it from direct children.

function hoistTypes(node) {
  // leaf token — return its type
  if (node && typeof node === 'object' && '$value' in node) {
    return node.$type || null;
  }
  if (!node || typeof node !== 'object') return null;

  const childKeys = Object.keys(node).filter(k => !k.startsWith('$'));
  if (childKeys.length === 0) return null;

  const childTypes = childKeys.map(k => hoistTypes(node[k]));

  // if any child has mixed types (returned null), can't hoist at this level
  if (childTypes.some(t => t === null)) return null;

  const unique = [...new Set(childTypes)];
  if (unique.length === 1) {
    node.$type = unique[0];
    // remove $type only from direct children that are leaf tokens
    childKeys.forEach(k => {
      const child = node[k];
      if (child && typeof child === 'object' && '$value' in child) {
        delete child.$type;
      }
    });
    return unique[0];
  }

  return null; // mixed types at this level
}

// ─── Write output ─────────────────────────────────────────────────────────────

const files = {
  'primitives.json':      primitives,
  'semantics.light.json': semanticsLight,
  'semantics.dark.json':  semanticsDark,
  'components.json':      components,
};

Object.entries(files).forEach(([filename, data]) => {
  hoistTypes(data);
  fs.writeFileSync(path.join(OUT_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  ✓ tokens/${filename}`);
});

console.log('\n✓ W3C-compliant tokens written to tokens/\n');

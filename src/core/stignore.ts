// Authentic Syncthing `.stignore` pattern compiler & matcher ported from upstream
// `lib/ignore/ignore.go` (MPL-2.0).
//
// Supported Syncthing semantics:
// - Comments (`// ...`) and blank lines
// - `#escape=<char>` directive before patterns
// - `#include <file>` recognized as informational entry
// - Prefix modifiers in any order (once each): `!` (negation), `(?i)` (case-insensitive), `(?d)` (deletable)
// - Leading `/` anchors pattern strictly to folder root
// - Leading `**/` matches at root and any nested depth
// - Unanchored patterns match at root and any nested depth
// - Trailing `/` matches contents beneath directory (`pattern/**`)
// - Non-trailing-slash patterns match both the entry itself and any children (`pattern/**`)
// - Glob syntax: `**` (recursive across `/`), `*` (within segment), `?` (single non-`/` char),
//   `[abc]` / `[!a-z]` character classes, `{a,b}` brace alternation, and escape character handling
// - Built-in Syncthing internal/temp files (`.stfolder`, `.stignore`, `.stversions`, `.syncthing.*.tmp`)
// - First-match-wins evaluation with exact matched line number and `canSkipDir` tracking

export interface StignoreParseIssue {
  readonly lineNumber: number;
  readonly rawLine: string;
  readonly severity: 'error' | 'info';
  readonly message: string;
}

export interface CompiledGlobVariant {
  readonly pattern: string;
  readonly regex: RegExp;
  readonly allowsSkippingIgnoredDirs: boolean;
}

export interface ParsedStignoreRule {
  readonly lineNumber: number;
  readonly rawLine: string;
  readonly normalizedPattern: string;
  readonly negated: boolean;
  readonly caseInsensitive: boolean;
  readonly deletable: boolean;
  readonly rooted: boolean;
  readonly variants: readonly CompiledGlobVariant[];
}

export interface CompiledStignore {
  readonly rawLines: readonly string[];
  readonly escapeChar: string;
  readonly rules: readonly ParsedStignoreRule[];
  readonly issues: readonly StignoreParseIssue[];
}

export type StignoreVerdict =
  | 'ignored'
  | 'ignored-deletable'
  | 'allowed-negated'
  | 'synced-default'
  | 'ignored-internal';

export interface StignoreTraceStep {
  readonly lineNumber: number;
  readonly rawLine: string;
  readonly matched: boolean;
  readonly effect: 'ignore' | 'ignore-deletable' | 'allow';
}

export interface StignoreEvalResult {
  readonly path: string;
  readonly verdict: StignoreVerdict;
  readonly ignored: boolean;
  readonly deletable: boolean;
  readonly negated: boolean;
  readonly caseInsensitive: boolean;
  readonly canSkipDir: boolean;
  readonly builtInReason: string | null;
  readonly matchedRule: ParsedStignoreRule | null;
  readonly trace: readonly StignoreTraceStep[];
}

export interface StignorePreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly content: string;
}

export const STIGNORE_PRESETS: readonly StignorePreset[] = Object.freeze([
  {
    id: 'os-junk',
    label: 'OS Metadata (?d)',
    description: 'Deletable macOS & Windows thumbnails and Spotlight artifacts',
    content: [
      '// Deletable OS metadata (Syncthing may delete when removing parent dirs)',
      '(?d).DS_Store',
      '(?d)(?i)thumbs.db',
      '(?d)(?i)desktop.ini',
      '(?d)._*',
      '(?d).Spotlight-V100',
      '(?d).Trashes',
    ].join('\n'),
  },
  {
    id: 'dev-monorepo',
    label: 'Node & Rust Dev',
    description: 'Ignore build caches while preserving docs & env templates',
    content: [
      '// Keep explicit documentation & template exceptions first (first-match-wins)',
      '!.env.example',
      '!/docs/dist/**',
      '',
      '// Dependency & build artifacts',
      'node_modules',
      'target/',
      'dist/',
      '.vite/',
      '(?d)**/.cache',
      '(?i)*.log',
    ].join('\n'),
  },
  {
    id: 'obsidian-vault',
    label: 'Obsidian Notes',
    description: 'Sync markdown & themes while skipping transient workspace state',
    content: [
      '// Keep core community plugin manifests',
      '!/.obsidian/community-plugins.json',
      '!/.obsidian/appearance.json',
      '',
      '// Ignore per-device UI layout & caches',
      '/.obsidian/workspace.json',
      '/.obsidian/workspace-mobile.json',
      '(?d).trash/**',
      '(?d)(?i)*.tmp',
    ].join('\n'),
  },
  {
    id: 'photo-library',
    label: 'Photos & RAW',
    description: 'Skip sidecar caches and scratch exports in camera sync folders',
    content: [
      '// Protect edited exports',
      '!/Exports/**',
      '',
      '// Ignore cache thumbnails & scratch files',
      '(?d).DS_Store',
      '(?d)(?i)thumbs.db',
      '(?i)**/*.tmp',
      '(?d)**/@eaDir',
      'Scratch/',
    ].join('\n'),
  },
]);

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles a Syncthing/gobwas glob pattern (separator `/`) into an anchored RegExp.
 * Throws an Error on malformed character classes or brace groups.
 */
export function compileGlobToRegex(pattern: string, caseInsensitive = false): RegExp {
  let out = '^';
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i] ?? '';

    if (ch === '\\') {
      if (i + 1 < pattern.length) {
        out += escapeRegexChar(pattern[i + 1] ?? '');
        i += 2;
      } else {
        out += '\\\\';
        i += 1;
      }
      continue;
    }

    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        // Consume consecutive '*'
        while (pattern[i] === '*') i += 1;
        if (pattern[i] === '/') {
          // '**/' matches zero or more directory segments
          out += '(?:.*/)?';
          i += 1;
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
      continue;
    }

    if (ch === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }

    if (ch === '[') {
      let j = i + 1;
      let negate = false;
      if (j < pattern.length && (pattern[j] === '!' || pattern[j] === '^')) {
        negate = true;
        j += 1;
      }
      if (j < pattern.length && pattern[j] === ']') {
        j += 1;
      }
      let body = '';
      let closed = false;
      while (j < pattern.length) {
        const c = pattern[j] ?? '';
        if (c === '\\' && j + 1 < pattern.length) {
          body += '\\' + (pattern[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (c === ']') {
          closed = true;
          j += 1;
          break;
        }
        body += c;
        j += 1;
      }
      if (!closed) {
        throw new Error('Unclosed character class "[" in pattern');
      }
      if (negate) {
        // Negated class in path glob must not cross '/'
        out += `(?!\\/)[${'^'}${body}]`;
      } else {
        out += `[${body}]`;
      }
      i = j;
      continue;
    }

    if (ch === '{') {
      let depth = 1;
      let j = i + 1;
      let current = '';
      const alts: string[] = [];
      while (j < pattern.length && depth > 0) {
        const c = pattern[j] ?? '';
        if (c === '\\' && j + 1 < pattern.length) {
          current += c + (pattern[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (c === '{') {
          depth += 1;
          current += c;
        } else if (c === '}') {
          depth -= 1;
          if (depth === 0) {
            alts.push(current);
          } else {
            current += c;
          }
        } else if (c === ',' && depth === 1) {
          alts.push(current);
          current = '';
        } else {
          current += c;
        }
        j += 1;
      }
      if (depth !== 0) {
        throw new Error('Unclosed brace group "{" in pattern');
      }
      const altSources = alts.map((alt) => {
        const inner = compileGlobToRegex(alt, false).source;
        return inner.slice(1, -1); // strip ^ and $
      });
      out += `(?:${altSources.join('|')})`;
      i = j;
      continue;
    }

    out += escapeRegexChar(ch);
    i += 1;
  }

  out += '$';
  return new RegExp(out, caseInsensitive ? 'i' : '');
}

function allowsSkippingIgnoredDirs(pattern: string, isIgnored: boolean): boolean {
  if (isIgnored) return true;
  if (!pattern || !pattern.startsWith('/')) return false;
  const trimmed = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
  if (trimmed.length === 0) return true;
  if (trimmed.slice(1).includes('/')) return false;
  const withoutTrailingDoubleStar = trimmed.endsWith('**')
    ? trimmed.slice(0, -2)
    : trimmed;
  return !withoutTrailingDoubleStar.includes('**');
}

function expandSingleLineVariants(
  baseLine: string,
  negated: boolean,
  caseInsensitive: boolean,
): CompiledGlobVariant[] {
  const isIgnored = !negated;
  const patternText = caseInsensitive ? baseLine.toLowerCase() : baseLine;

  const buildVariant = (rawPat: string, compilePat: string): CompiledGlobVariant => ({
    pattern: rawPat,
    regex: compileGlobToRegex(compilePat, caseInsensitive),
    allowsSkippingIgnoredDirs: allowsSkippingIgnoredDirs(rawPat, isIgnored),
  });

  if (patternText.startsWith('/')) {
    return [buildVariant(patternText, patternText.slice(1))];
  }

  if (patternText.startsWith('**/')) {
    const first = buildVariant(patternText, patternText);
    const rest = patternText.slice(3);
    if (!rest) return [first];
    return [first, buildVariant(rest, rest)];
  }

  return [
    buildVariant(patternText, patternText),
    buildVariant(`**/${patternText}`, `**/${patternText}`),
  ];
}

function applyEscapeCharNormalization(line: string, escapeChar: string): string {
  if (escapeChar === '\\') {
    return line;
  }
  const slashed = line.replace(/\\/g, '/');
  // Replace single escapeChar with '\' while preserving doubled escapeChar as literal escapeChar
  let out = '';
  for (let i = 0; i < slashed.length; i += 1) {
    if (slashed[i] === escapeChar) {
      if (slashed[i + 1] === escapeChar) {
        out += `\\${escapeChar}`;
        i += 1;
      } else {
        out += '\\';
      }
    } else {
      out += slashed[i] ?? '';
    }
  }
  return out;
}

/**
 * Parses and compiles a full `.stignore` text document into executable rules and diagnostics.
 */
export function compileStignore(content: string): CompiledStignore {
  const rawLines = content.split(/\r?\n/);
  const rules: ParsedStignoreRule[] = [];
  const issues: StignoreParseIssue[] = [];
  const seenLines = new Set<string>();

  let escapeChar = '\\';
  let escapeDirectiveSeen = false;

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const lineNumber = idx + 1;
    const rawLine = rawLines[idx] ?? '';
    const trimmed = rawLine.trim();

    if (trimmed === '' || trimmed.startsWith('//')) {
      continue;
    }

    if (trimmed.startsWith('#escape')) {
      if (escapeDirectiveSeen) {
        issues.push({
          lineNumber,
          rawLine,
          severity: 'error',
          message: 'Multiple #escape= directives found in .stignore.',
        });
        continue;
      }
      if (rules.length > 0) {
        issues.push({
          lineNumber,
          rawLine,
          severity: 'error',
          message: '#escape= directive must appear before any ignore patterns.',
        });
        continue;
      }
      const afterPrefix = trimmed.slice('#escape'.length).trim();
      const eqIdx = afterPrefix.indexOf('=');
      const escValue = eqIdx === 0 ? afterPrefix.slice(1).trim() : '';
      if (eqIdx === 0 && [...escValue].length === 1) {
        escapeDirectiveSeen = true;
        escapeChar = escValue;
      } else {
        issues.push({
          lineNumber,
          rawLine,
          severity: 'error',
          message: 'Invalid #escape= directive; expected a single escape character (e.g. #escape=|).',
        });
      }
      continue;
    }

    if (seenLines.has(trimmed)) {
      continue;
    }
    seenLines.add(trimmed);

    const normalizedEscapes = applyEscapeCharNormalization(trimmed, escapeChar);

    if (normalizedEscapes.startsWith('#include')) {
      const rest = normalizedEscapes.slice('#include'.length).trim();
      if (!rest) {
        issues.push({
          lineNumber,
          rawLine,
          severity: 'error',
          message: 'Invalid #include directive: missing target file path.',
        });
      } else {
        issues.push({
          lineNumber,
          rawLine,
          severity: 'info',
          message: `#include ${rest} noted (external filesystem includes are not loaded in browser evaluation).`,
        });
      }
      continue;
    }

    // Parse prefix flags in any order, once each (upstream lib/ignore/ignore.go)
    let work = normalizedEscapes;
    let negated = false;
    let caseInsensitive = false;
    let deletable = false;
    let seenNeg = false;
    let seenCase = false;
    let seenDel = false;

    while (true) {
      if (work.startsWith('!') && !seenNeg) {
        seenNeg = true;
        negated = true;
        work = work.slice(1);
      } else if (work.startsWith('(?i)') && !seenCase) {
        seenCase = true;
        caseInsensitive = true;
        work = work.slice(4);
      } else if (work.startsWith('(?d)') && !seenDel) {
        seenDel = true;
        deletable = true;
        work = work.slice(4);
      } else {
        break;
      }
    }

    if (!work) {
      issues.push({
        lineNumber,
        rawLine,
        severity: 'error',
        message: 'Missing pattern after prefix modifier.',
      });
      continue;
    }

    try {
      const variants: CompiledGlobVariant[] = [];
      if (work.endsWith('/**')) {
        variants.push(...expandSingleLineVariants(work, negated, caseInsensitive));
      } else if (work.endsWith('/')) {
        variants.push(...expandSingleLineVariants(`${work}**`, negated, caseInsensitive));
      } else {
        variants.push(...expandSingleLineVariants(work, negated, caseInsensitive));
        variants.push(...expandSingleLineVariants(`${work}/**`, negated, caseInsensitive));
      }

      rules.push({
        lineNumber,
        rawLine: trimmed,
        normalizedPattern: work,
        negated,
        caseInsensitive,
        deletable,
        rooted: work.startsWith('/'),
        variants,
      });
    } catch (error) {
      issues.push({
        lineNumber,
        rawLine,
        severity: 'error',
        message: error instanceof Error ? error.message : 'Invalid glob pattern',
      });
    }
  }

  return { rawLines, escapeChar, rules, issues };
}

/**
 * Normalizes a user-supplied file path into a relative Syncthing POSIX path.
 */
export function normalizeRelativeSyncPath(rawPath: string): string {
  let clean = rawPath.trim().replace(/\\/g, '/');
  while (clean.startsWith('./')) {
    clean = clean.slice(2);
  }
  clean = clean.replace(/^\/+/, '').replace(/\/+$/, '');
  return clean;
}

/**
 * Checks whether a path is a built-in Syncthing internal or temporary file.
 */
export function detectSyncthingBuiltInIgnore(relPath: string): string | null {
  const segments = relPath.split('/');
  const base = segments[segments.length - 1] ?? '';

  if (
    segments[0] === '.stfolder' ||
    segments[0] === '.stversions' ||
    relPath === '.stignore'
  ) {
    return 'Syncthing internal metadata';
  }

  if (
    (base.startsWith('.syncthing.') && base.endsWith('.tmp')) ||
    (base.startsWith('~syncthing~') && base.endsWith('.tmp'))
  ) {
    return 'Syncthing temporary transfer file';
  }

  return null;
}

/**
 * Evaluates a single file path against a compiled `.stignore` document using
 * Syncthing's exact first-match-wins algorithm.
 */
export function evaluateStignorePath(
  compiled: CompiledStignore,
  rawPath: string,
): StignoreEvalResult {
  const path = normalizeRelativeSyncPath(rawPath);

  if (!path || path === '.') {
    return {
      path: '.',
      verdict: 'synced-default',
      ignored: false,
      deletable: false,
      negated: false,
      caseInsensitive: false,
      canSkipDir: false,
      builtInReason: null,
      matchedRule: null,
      trace: [],
    };
  }

  const builtInReason = detectSyncthingBuiltInIgnore(path);
  if (builtInReason) {
    return {
      path,
      verdict: 'ignored-internal',
      ignored: true,
      deletable: false,
      negated: false,
      caseInsensitive: false,
      canSkipDir: true,
      builtInReason,
      matchedRule: null,
      trace: [],
    };
  }

  const lowercasePath = path.toLowerCase();
  const trace: StignoreTraceStep[] = [];
  let canSkipDir = true;

  for (const rule of compiled.rules) {
    let ruleMatched = false;
    for (const variant of rule.variants) {
      if (canSkipDir && !variant.allowsSkippingIgnoredDirs) {
        canSkipDir = false;
      }
      const candidate = rule.caseInsensitive ? lowercasePath : path;
      if (variant.regex.test(candidate)) {
        ruleMatched = true;
        break;
      }
    }

    const effect: StignoreTraceStep['effect'] = rule.negated
      ? 'allow'
      : rule.deletable
        ? 'ignore-deletable'
        : 'ignore';

    trace.push({
      lineNumber: rule.lineNumber,
      rawLine: rule.rawLine,
      matched: ruleMatched,
      effect,
    });

    if (ruleMatched) {
      const verdict: StignoreVerdict = rule.negated
        ? 'allowed-negated'
        : rule.deletable
          ? 'ignored-deletable'
          : 'ignored';

      return {
        path,
        verdict,
        ignored: !rule.negated,
        deletable: !rule.negated && rule.deletable,
        negated: rule.negated,
        caseInsensitive: rule.caseInsensitive,
        canSkipDir: !rule.negated && canSkipDir,
        builtInReason: null,
        matchedRule: rule,
        trace,
      };
    }
  }

  return {
    path,
    verdict: 'synced-default',
    ignored: false,
    deletable: false,
    negated: false,
    caseInsensitive: false,
    canSkipDir: false,
    builtInReason: null,
    matchedRule: null,
    trace,
  };
}

export function countActiveStignoreRules(content: string): number {
  return compileStignore(content).rules.length;
}

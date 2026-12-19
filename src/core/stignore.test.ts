import { describe, expect, it } from 'vitest';
import {
  compileStignore,
  countActiveStignoreRules,
  evaluateStignorePath,
} from './stignore';

describe('Syncthing .stignore compiler & evaluator', () => {
  it('supports comments, blank lines, negation (!), (?i), (?d), /root, and ** globs', () => {
    const content = [
      '// Keep explicit root & nested exceptions first',
      '!/docs/dist/**',
      '!(?i)README.md',
      '',
      '// Deletable OS artifacts (case-insensitive)',
      '(?d)(?i)thumbs.db',
      '(?d).DS_Store',
      '',
      '// Root-anchored vs unanchored rules',
      '/root-only.log',
      'node_modules',
      'target/',
      '**/*.tmp',
    ].join('\n');

    const compiled = compileStignore(content);
    expect(compiled.issues).toHaveLength(0);
    expect(compiled.rules).toHaveLength(8);
    expect(countActiveStignoreRules(content)).toBe(8);

    // Negated root-anchored recursive glob wins over later rules
    const docsDist = evaluateStignorePath(compiled, 'docs/dist/assets/index.js');
    expect(docsDist.verdict).toBe('allowed-negated');
    expect(docsDist.ignored).toBe(false);
    expect(docsDist.negated).toBe(true);
    expect(docsDist.matchedRule?.lineNumber).toBe(2);

    // Case-insensitive negation matches both root and nested dirs
    const nestedReadme = evaluateStignorePath(compiled, 'packages/app/readme.MD');
    expect(nestedReadme.verdict).toBe('allowed-negated');
    expect(nestedReadme.caseInsensitive).toBe(true);
    expect(nestedReadme.matchedRule?.lineNumber).toBe(3);

    // Combined (?d)(?i) matches uppercase nested Thumbs.db as deletable ignore
    const thumbs = evaluateStignorePath(compiled, 'Photos/2026/THUMBS.DB');
    expect(thumbs.verdict).toBe('ignored-deletable');
    expect(thumbs.ignored).toBe(true);
    expect(thumbs.deletable).toBe(true);
    expect(thumbs.caseInsensitive).toBe(true);
    expect(thumbs.matchedRule?.lineNumber).toBe(6);

    // /root-only.log matches root only, NOT nested subdirectories
    const rootLog = evaluateStignorePath(compiled, 'root-only.log');
    expect(rootLog.ignored).toBe(true);
    expect(rootLog.matchedRule?.lineNumber).toBe(10);

    const nestedRootLog = evaluateStignorePath(compiled, 'sub/root-only.log');
    expect(nestedRootLog.verdict).toBe('synced-default');
    expect(nestedRootLog.ignored).toBe(false);

    // Unanchored directory name matches both directory and nested files inside it
    const nmFile = evaluateStignorePath(compiled, 'apps/web/node_modules/react/index.js');
    expect(nmFile.verdict).toBe('ignored');
    expect(nmFile.matchedRule?.lineNumber).toBe(11);

    // Trailing slash matches contents inside target/
    const targetArtifact = evaluateStignorePath(compiled, 'crate/target/release/bin');
    expect(targetArtifact.ignored).toBe(true);
    expect(targetArtifact.matchedRule?.lineNumber).toBe(12);

    // Leading **/ matches both at root and deeply nested
    const rootTmp = evaluateStignorePath(compiled, 'scratch.tmp');
    expect(rootTmp.ignored).toBe(true);
    expect(rootTmp.matchedRule?.lineNumber).toBe(13);

    const deepTmp = evaluateStignorePath(compiled, 'a/b/c/scratch.tmp');
    expect(deepTmp.ignored).toBe(true);
    expect(deepTmp.matchedRule?.lineNumber).toBe(13);
  });

  it('enforces first-match-wins ordering and produces a complete evaluation trace', () => {
    const compiled = compileStignore(['*.log', '!important.log'].join('\n'));
    const res = evaluateStignorePath(compiled, 'important.log');
    // In Syncthing, first match wins: *.log on line 1 ignores before !important.log on line 2
    expect(res.ignored).toBe(true);
    expect(res.matchedRule?.lineNumber).toBe(1);
    expect(res.trace).toHaveLength(1);
    expect(res.trace[0]?.matched).toBe(true);

    // Reversed order allows important.log while ignoring debug.log
    const reordered = compileStignore(['!important.log', '*.log'].join('\n'));
    const allowed = evaluateStignorePath(reordered, 'important.log');
    expect(allowed.verdict).toBe('allowed-negated');
    expect(allowed.matchedRule?.lineNumber).toBe(1);

    const debugLog = evaluateStignorePath(reordered, 'debug.log');
    expect(debugLog.verdict).toBe('ignored');
    expect(debugLog.matchedRule?.lineNumber).toBe(2);
    expect(debugLog.trace).toHaveLength(2);
    expect(debugLog.trace[0]?.matched).toBe(false);
    expect(debugLog.trace[1]?.matched).toBe(true);
  });

  it('recognizes Syncthing built-in internal and temporary files before user rules', () => {
    const compiled = compileStignore('!/**');
    expect(evaluateStignorePath(compiled, '.stfolder').verdict).toBe('ignored-internal');
    expect(evaluateStignorePath(compiled, '.stignore').verdict).toBe('ignored-internal');
    expect(evaluateStignorePath(compiled, '.stversions/old.md').verdict).toBe(
      'ignored-internal',
    );
    expect(
      evaluateStignorePath(compiled, 'docs/.syncthing.notes.md.tmp').verdict,
    ).toBe('ignored-internal');
  });

  it('supports character classes, brace alternations, #escape=, and reports syntax errors', () => {
    const compiled = compileStignore(
      [
        '#escape=|',
        '*.{bak,orig}',
        'cache-[0-9]?',
        'file|[literal|].txt',
        '#include shared-ignores.txt',
        '!',
        'broken[class',
      ].join('\n'),
    );

    expect(compiled.escapeChar).toBe('|');
    expect(compiled.issues.some((i) => i.severity === 'info' && i.lineNumber === 5)).toBe(true);
    expect(compiled.issues.some((i) => i.severity === 'error' && i.lineNumber === 6)).toBe(true);
    expect(compiled.issues.some((i) => i.severity === 'error' && i.lineNumber === 7)).toBe(true);

    expect(evaluateStignorePath(compiled, 'db.bak').ignored).toBe(true);
    expect(evaluateStignorePath(compiled, 'db.orig').ignored).toBe(true);
    expect(evaluateStignorePath(compiled, 'db.txt').ignored).toBe(false);
    expect(evaluateStignorePath(compiled, 'cache-4a').ignored).toBe(true);
    expect(evaluateStignorePath(compiled, 'cache-4ab').ignored).toBe(false);
    expect(evaluateStignorePath(compiled, 'file[literal].txt').ignored).toBe(true);
  });
});

import { globSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import config from '../../vitest.config';

// A threshold glob that matches no file passes silently (nothing to measure), so a renamed
// folder would switch its minimum off without a sound. Every glob must match a source file.
it('every coverage threshold glob matches at least one source file', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const thresholds = config.test?.coverage?.thresholds ?? {};
  // Every key that isn't one of vitest's own options is a glob.
  const options = ['lines', 'functions', 'branches', 'statements', 'perFile', 'autoUpdate', '100'];
  const globs = Object.keys(thresholds).filter((key) => !options.includes(key));

  expect(globs.length).toBeGreaterThan(0);
  for (const glob of globs) {
    const sources = globSync(glob, { cwd: root }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(sources, glob).not.toHaveLength(0);
  }
});

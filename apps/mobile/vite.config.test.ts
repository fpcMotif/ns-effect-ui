import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { masonPostcssPlugins, normalizeMasonDeclaration } from '@nstudio/nativescript-effect-ui/postcss';

const appDir = import.meta.dirname;

describe('apps/mobile Mason PostCSS pipeline', () => {
  it('preserves px units on line-height so lengths are not treated as multipliers', () => {
    expect(normalizeMasonDeclaration('line-height', 'calc(var(--spacing) * 8)')).toBe('32px');
    expect(normalizeMasonDeclaration('line-height', '2rem')).toBe('32px');
    expect(normalizeMasonDeclaration('line-height', '1.25rem')).toBe('20px');
    expect(normalizeMasonDeclaration('line-height', '1.25')).toBe('1.25');
    expect(normalizeMasonDeclaration('line-height', '1')).toBe('1');
  });

  it('resolves Tailwind utilities through the app pipeline', async () => {
    const req = createRequire(import.meta.url);
    const postcss = req('postcss') as typeof import('postcss');
    const css = `@import "tailwindcss";\n@source inline("text-2xl leading-8 leading-none gap-4 grid-cols-3");`;
    const result = await postcss(masonPostcssPlugins({ projectRoot: appDir }) as never).process(css, {
      from: resolve(appDir, 'src/app.css'),
    });

    expect(result.css).toMatch(/\.leading-8\s*\{[^}]*line-height:\s*32px/);
    expect(result.css).not.toMatch(/\.leading-8\s*\{[^}]*line-height:\s*32\s*;/);
    expect(result.css).toMatch(/\.leading-none\s*\{[^}]*line-height:\s*1\b/);
    expect(result.css).toMatch(/\.gap-4\s*\{[^}]*gap:\s*16\b/);
    expect(result.css).toMatch(/\.grid-cols-3\s*\{[^}]*grid-template-columns:\s*1fr 1fr 1fr/);
  });
});

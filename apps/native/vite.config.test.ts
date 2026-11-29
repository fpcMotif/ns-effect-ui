import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nativescript/vite/typescript', () => ({
  typescriptConfig: () => ({}),
}));

import { convertMasonValue, makeMasonPostcssPlugins } from './vite.config.mts';

describe('apps/native vite Mason PostCSS pipeline', () => {
  it('preserves px units on line-height so lengths are not treated as multipliers', () => {
    expect(convertMasonValue('line-height', 'calc(var(--spacing) * 8)')).toBe('32px');
    expect(convertMasonValue('line-height', '2rem')).toBe('32px');
    expect(convertMasonValue('line-height', '1.25rem')).toBe('20px');
    // Unitless multipliers remain unitless
    expect(convertMasonValue('line-height', '1.25')).toBe('1.25');
    expect(convertMasonValue('line-height', '1')).toBe('1');
  });

  it('continues converting spacing, rem, and grid repeat values for layout properties', () => {
    expect(convertMasonValue('gap', 'calc(var(--spacing) * 4)')).toBe('16');
    expect(convertMasonValue('max-height', '2rem')).toBe('32');
    expect(convertMasonValue('grid-template-columns', 'repeat(3, minmax(0, 1fr))')).toBe(
      '1fr 1fr 1fr',
    );
  });

  it('resolves Tailwind leading-8 to line-height: 32px in the full PostCSS pipeline', async () => {
    const req = createRequire(import.meta.url);
    const postcss = req('postcss') as typeof import('postcss');
    const plugins = makeMasonPostcssPlugins();
    const css = `@import "tailwindcss";\n@source inline("text-2xl leading-8 leading-none gap-4");`;
    const result = await postcss(plugins as never).process(css, {
      from: resolve(import.meta.dirname, 'src/app.css'),
    });

    expect(result.css).toMatch(/\.leading-8\s*\{[^}]*line-height:\s*32px/);
    expect(result.css).not.toMatch(/\.leading-8\s*\{[^}]*line-height:\s*32\s*;/);
    expect(result.css).toMatch(/\.leading-none\s*\{[^}]*line-height:\s*1\b/);
    expect(result.css).toMatch(/\.gap-4\s*\{[^}]*gap:\s*16\b/);
  });
});

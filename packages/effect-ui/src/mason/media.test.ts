import { describe, expect, it } from 'vitest';
import { evaluateMediaQuery, type MediaEnvironment } from './media.js';

const phone: MediaEnvironment = { width: 390, height: 844, colorScheme: 'light' };
const tablet: MediaEnvironment = { width: 1024, height: 768, colorScheme: 'dark' };

describe('evaluateMediaQuery', () => {
  it('evaluates Level 4 range syntax with rem units', () => {
    expect(evaluateMediaQuery('(width < 48rem)', phone)).toBe(true);
    expect(evaluateMediaQuery('(width >= 48rem)', phone)).toBe(false);
    expect(evaluateMediaQuery('(width >= 48rem)', tablet)).toBe(true);
    expect(evaluateMediaQuery('(48rem <= width)', tablet)).toBe(true);
    expect(evaluateMediaQuery('(300px < width <= 400px)', phone)).toBe(true);
    expect(evaluateMediaQuery('(300px < width <= 380px)', phone)).toBe(false);
  });

  it('evaluates reversed, equality and double-bounded ranges', () => {
    expect(evaluateMediaQuery('(400px > width)', phone)).toBe(true);
    expect(evaluateMediaQuery('(width = 390px)', phone)).toBe(true);
    expect(evaluateMediaQuery('(height >= 800px)', phone)).toBe(true);
    expect(evaluateMediaQuery('(48rem <= width < 64rem)', phone)).toBe(false);
    expect(evaluateMediaQuery('(48rem <= width < 64rem)', { ...phone, width: 800 })).toBe(true);
    expect(evaluateMediaQuery('(max-width: 63.99rem)', tablet)).toBe(false);
  });

  it('evaluates min-/max- features in px, rem and em', () => {
    expect(evaluateMediaQuery('(min-width: 48rem)', phone)).toBe(false);
    expect(evaluateMediaQuery('(max-width: 768px)', phone)).toBe(true);
    expect(evaluateMediaQuery('(min-width: 40em)', tablet)).toBe(true);
    expect(evaluateMediaQuery('(max-height: 800px)', tablet)).toBe(true);
  });

  it('combines conditions with and / or / not / comma lists and media types', () => {
    expect(evaluateMediaQuery('screen and (min-width: 300px) and (orientation: portrait)', phone)).toBe(true);
    expect(evaluateMediaQuery('(min-width: 900px), (orientation: portrait)', phone)).toBe(true);
    expect(evaluateMediaQuery('not all and (min-width: 900px)', phone)).toBe(true);
    expect(evaluateMediaQuery('print and (min-width: 1px)', phone)).toBe(false);
    expect(evaluateMediaQuery('print', phone)).toBe(false);
    expect(evaluateMediaQuery('not (width >= 48rem)', phone)).toBe(true);
    expect(evaluateMediaQuery('screen and (width >= 320px) and (width < 48rem)', phone)).toBe(true);
    expect(evaluateMediaQuery('((min-width: 900px) or (prefers-color-scheme: dark))', tablet)).toBe(true);
  });

  it('evaluates color scheme, orientation and touch-device features', () => {
    expect(evaluateMediaQuery('(prefers-color-scheme: dark)', tablet)).toBe(true);
    expect(evaluateMediaQuery('(prefers-color-scheme: dark)', phone)).toBe(false);
    expect(evaluateMediaQuery('(orientation: landscape)', tablet)).toBe(true);
    expect(evaluateMediaQuery('(hover: hover)', phone)).toBe(false);
    expect(evaluateMediaQuery('(pointer: coarse)', phone)).toBe(true);
  });

  it('returns undefined only for a query it cannot understand at all', () => {
    expect(evaluateMediaQuery('(scripting: enabled)', phone)).toBeUndefined();
    expect(evaluateMediaQuery('(scripting: enabled), (min-width: 1px)', phone)).toBe(true);
  });
});

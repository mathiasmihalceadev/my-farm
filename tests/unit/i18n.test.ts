import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { loadContent } from '../../src/content';
import { detectLanguage, I18n } from '../../src/i18n';

describe('i18n', () => {
  it('ro and en have exactly the same keys, all non-empty', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ro).sort());
    for (const v of [...Object.values(en), ...Object.values(ro)]) expect(v.trim()).not.toBe('');
  });

  it('every item has a name in both languages', () => {
    for (const id of loadContent().items.keys()) {
      expect(ro).toHaveProperty([`items.${id}`]);
      expect(en).toHaveProperty([`items.${id}`]);
    }
  });

  it('replaces placeholders', () => {
    expect(new I18n('en').t('hud.day', { weekday: 'Monday', day: 3 })).toBe('Monday, day 3');
    expect(new I18n('ro').t('debug.speed', { scale: 5 })).toBe('Viteza timpului: ×5');
  });

  it('takes the language from the url, then the saved choice, else Romanian (never the browser locale)', () => {
    expect(detectLanguage('?lang=en', 'ro')).toBe('en');
    expect(detectLanguage('', 'en')).toBe('en');
    expect(detectLanguage('', null)).toBe('ro');
    expect(detectLanguage('?lang=de', undefined)).toBe('ro');
  });

  it('every task has a name in both languages', () => {
    for (const id of loadContent().tasks.keys()) {
      expect(ro).toHaveProperty([`tasks.${id}`]);
      expect(en).toHaveProperty([`tasks.${id}`]);
    }
  });

  it('no Phaser text, button or setText in src/game is given a literal string with words', () => {
    const offenders: string[] = [];
    const files = tsFiles(fileURLToPath(new URL('../../src/game', import.meta.url)));
    expect(files.length).toBeGreaterThan(10);
    let calls = 0;
    for (const file of files) {
      calls += (readFileSync(file, 'utf8').match(/\.(text|button|setText)\(/g) ?? []).length;
      const src = readFileSync(file, 'utf8');
      for (const call of literalTextArgs(src)) offenders.push(`${file.split('src/game/')[1]}: ${call}`);
    }
    expect(calls).toBeGreaterThan(30);
    expect(offenders).toEqual([]);
  });

  it('the static check catches literals', () => {
    expect(literalTextArgs(`this.add.text(1, 2, 'Hello', {})`)).toEqual(["'Hello'"]);
    expect(literalTextArgs('w.button(cx, f(y, 2), `Go ${n}`, () => 1)')).toEqual(['`Go ${n}`']);
    expect(literalTextArgs(`t.setText("Score")`)).toEqual(['"Score"']);
    expect(literalTextArgs('t.setText(`${a}/${b}`); this.text(0, 0, i18n.t("x"), 7); g.button(1, 2, \'+\', go)')).toEqual([]);
  });
});

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.d.ts') ? [path] : [];
  });
}

/** Splits a call's arguments at top-level commas (enough for this codebase's calls). */
function callArgs(src: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = open + 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      depth--;
      if (depth === 0) {
        args.push(src.slice(start, i).trim());
        return args;
      }
    } else if (c === ',' && depth === 1) {
      args.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  return args;
}

/** Literal strings containing letters passed as the shown text of text(x, y, value), button(x, y, label) or setText(value). */
function literalTextArgs(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\.(text|button|setText)\(/g)) {
    const args = callArgs(src, m.index + m[0].length - 1);
    const value = m[1] === 'setText' ? args[0] : args[2];
    if (!value || !/^['"`]/.test(value)) continue;
    const words = value.replace(/\$\{[^}]*\}/g, '');
    if (/\p{L}/u.test(words.slice(1, -1))) out.push(value);
  }
  return out;
}


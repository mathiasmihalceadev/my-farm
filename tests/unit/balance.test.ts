import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { fightBoss, type BotOptions, type BotResult } from './bossBot';

/**
 * Balancing the boss fights with a simulated player (v0.4 stage 6, tests/unit/bossBot.ts): a player who reads
 * the warnings and strikes when the boss tires wins with the gear the story gives by then, in a sensible time,
 * losing some hearts on the way; one who never steps aside loses (faints at least once in the same time).
 * Set BALANCE_LOG=<file> to write the numbers.
 */
const content = loadContent();
const BOSSES: (Omit<BotOptions, 'dodge' | 'seconds'> & { name: string; max: number })[] = [
  // chapter 2: the copper sword, five hearts
  { name: 'Old Bear', boss: 'enemy.old-bear', weapon: 'weapon.sword-copper', health: 10, max: 150 },
  // chapter 3: the copper sword, a lantern to light the lamps, five hearts
  {
    name: 'Mayor Strigoi',
    boss: 'enemy.strigoi-mayor',
    weapon: 'weapon.sword-copper',
    health: 10,
    max: 210,
    night: true,
    lamps: { object: 'object.belfry-lamp', lit: 'object.belfry-lamp-lit', count: 4, radius: 5 },
  },
  // chapter 5: the iron sword from her hut, six hearts (the iele's blessing)
  { name: 'Muma Pădurii', boss: 'enemy.muma-padurii', weapon: 'weapon.sword-iron', health: 12, max: 240 },
];
// stage 5's Vâlva, when this branch has her
if (content.enemies.byId.get('enemy.valva')?.boss) BOSSES.push({ name: 'Vâlva', boss: 'enemy.valva', weapon: 'weapon.sword-iron', health: 12, max: 240 });

const log = (name: string, who: string, r: BotResult) => {
  const line = `${name} (${who}): ${r.won ? 'won' : 'lost'} in ${r.seconds} s, ${r.hurt} half-hearts lost, fainted ${r.fainted}x, ${r.rolls} rolls, lowest ${r.lowest}`;
  if (process.env.BALANCE_LOG) appendFileSync(process.env.BALANCE_LOG, line + '\n');
};

describe('boss balance (simulated player)', () => {
  for (const b of BOSSES) {
    it(`${b.name}: a player who dodges on the warnings and strikes when it tires wins, not trivially`, { timeout: 120000 }, () => {
      const r = fightBoss({ ...b, dodge: true, seconds: b.max });
      log(b.name, 'dodging', r);
      expect(r.won, JSON.stringify(r)).toBe(true);
      // not trivial: it takes a while and costs some health
      expect(r.seconds).toBeGreaterThan(20);
      expect(r.hurt).toBeGreaterThan(0);
      // in a sensible time, without fainting more than once
      expect(r.seconds).toBeLessThan(b.max);
      expect(r.fainted).toBeLessThanOrEqual(1);
    });

    it(`${b.name}: a player who never steps aside loses`, { timeout: 120000 }, () => {
      const r = fightBoss({ ...b, dodge: false, seconds: b.max });
      log(b.name, 'standing', r);
      expect(r.fainted, JSON.stringify(r)).toBeGreaterThan(0);
    });
  }
});

import { enemyDefOf, lightAt, type Enemy, type Simulation, type Vec2 } from '../../src/sim';
import { addObject, objectsOf } from '../../src/sim/systems/world';
import { simOn, standOn } from './helpers';

/**
 * A simulated player for balancing the boss fights (v0.4 stage 6): it plays through the simulation's own
 * commands (move, attack, dodge, interact) at 60 steps a second, reading only what the screen shows (where
 * everyone stands, who winds up, the marks of the roots, a boss leaning tired, which lamps are lit).
 *
 * Strategy with `dodge`: get out of the way of a warned attack (off the marks of the roots, out of reach of a
 * swipe or slam, aside from a charge, off the shadows of falling rocks, rolling when the blow is about to land);
 * strike when the boss is tired (or rising from the water),
 * and the helpers that come too close; otherwise keep a few steps away. Without `dodge` it never steps aside:
 * it walks up to the boss and keeps swinging.
 */
export interface BotOptions {
  boss: string;
  weapon: string;
  /** Half-hearts of health. */
  health: number;
  dodge: boolean;
  /** Game seconds before giving up. */
  seconds: number;
  /** The Mayor's lamps: set up round the arena, lit by the bot as needed (it carries a lantern). */
  lamps?: { object: string; lit: string; count: number; radius: number };
  night?: boolean;
  /** Seconds a warning must have shown before the bot reacts to it (a person's reaction time). */
  react?: number;
  /** Share of warnings it misses altogether (it keeps doing what it did): a person's mistakes. */
  slips?: number;
  /** Called every half second with what the fight looks like (for tuning). */
  trace?: (line: string) => void;
}

export interface BotResult {
  won: boolean;
  seconds: number;
  /** Half-hearts lost (over all tries), times fainted (a retry at the arena's edge), rolls made. */
  hurt: number;
  fainted: number;
  rolls: number;
  /** Shortest health left during a won try (half-hearts). */
  lowest: number;
}

const T = 16;
const OPEN = ['#'.repeat(54), ...Array.from({ length: 40 }, () => '#' + '.'.repeat(52) + '#'), '#'.repeat(54)];
const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};

export function fightBoss(o: BotOptions): BotResult {
  const sim: Simulation = simOn(OPEN, 7);
  standOn(sim, 27, 30, 'up');
  sim.state.wildlife.actors = [];
  sim.state.time.minute = o.night ? 22 * 60 : 10 * 60;
  sim.state.time.timeScale = 0;
  sim.state.health.max = o.health;
  sim.state.health.current = o.health;
  sim.state.inventory.slots.fill(null);
  sim.state.inventory.slots[0] = { item: o.weapon, count: 1 };
  if (o.lamps) sim.state.inventory.slots[1] = { item: 'tool.lantern', count: 1 };
  sim.state.inventory.selected = 0;
  sim.step();
  sim.dispatch({ type: 'debugSpawnEnemy', enemy: o.boss, dx: 0, dy: -9 * T });
  const boss = sim.state.enemies.actors.find((a) => a.type === o.boss)!;
  const home = { x: boss.x, y: boss.y };
  const arena = sim.content.enemies.byId.get(o.boss)!.boss!.arena * T;
  if (o.lamps)
    for (let i = 0; i < o.lamps.count; i++) {
      const a = Math.PI / 4 + (i * Math.PI * 2) / o.lamps.count;
      addObject(sim, 'map.test', o.lamps.object, { x: Math.round(home.x / T + Math.cos(a) * o.lamps.radius - 0.5), y: Math.round(home.y / T + Math.sin(a) * o.lamps.radius) });
    }
  let won = false;
  let hurt = 0;
  let fainted = 0;
  let rolls = 0;
  let lowest = o.health;
  let tryLowest = o.health;
  sim.events.on('playerHurt', ({ amount }) => (hurt += amount));
  sim.events.on('bossEnded', ({ beaten, retry }) => {
    if (beaten) {
      won = true;
      lowest = Math.min(lowest, tryLowest);
    }
    if (retry) {
      fainted++;
      tryLowest = o.health;
    }
  });
  sim.events.on('dodgeStarted', () => rolls++);
  const p = sim.state.player;
  let lastMove = { x: 0, y: 0 };
  const move = (d: Vec2) => {
    const u = Math.hypot(d.x, d.y) > 0.01 ? unit(d) : { x: 0, y: 0 };
    if (Math.abs(u.x - lastMove.x) + Math.abs(u.y - lastMove.y) > 0.05) sim.dispatch({ type: 'move', dir: u });
    lastMove = u;
  };
  const centre = (e: Enemy) => ({ x: e.x, y: e.y - (enemyDefOf(sim.content, e)!.flies ? 14 : enemyDefOf(sim.content, e)!.radius) });
  const me = () => ({ x: p.x, y: p.y - 10 });
  /** Keeps a wanted heading inside the arena (and off its edge). */
  const inArena = (d: Vec2): Vec2 => {
    const fx = p.x + d.x * 24 - home.x;
    const fy = p.y + d.y * 24 - home.y;
    if (Math.hypot(fx, fy) < arena - 20) return d;
    return unit({ x: d.x - fx / arena, y: d.y - fy / arena });
  };
  const lamps = () => (o.lamps ? objectsOf(sim, 'map.test').filter((x) => x.type === o.lamps!.object || x.type === o.lamps!.lit) : []);

  // its own mistakes, the same every run: one roll of the dice per warning it sees
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  /** Per enemy: how many warnings it has shown, the mode it was in, and whether this one is missed. */
  const seen = new Map<number, { n: number; mode: string; missed: boolean }>();
  const missed = (e: Enemy) => {
    let s = seen.get(e.id);
    if (!s) seen.set(e.id, (s = { n: 0, mode: '', missed: false }));
    if (e.mode === 'windup' && s.mode !== 'windup') {
      s.n++;
      s.missed = rand() < (o.slips ?? 0.3);
    }
    s.mode = e.mode;
    return s.missed;
  };
  const steps = Math.round(o.seconds * 60);
  let t = 0;
  for (; t < steps && !won; t++) {
    tryLowest = Math.min(tryLowest, sim.state.health.current);
    if (o.trace && t % 30 === 0)
      o.trace(`${(t / 60).toFixed(1)}s boss ${boss.mode} hp ${boss.hp.toFixed(1)} at ${Math.round(boss.x)},${Math.round(boss.y)} farmer ${Math.round(p.x)},${Math.round(p.y)} hp ${sim.state.health.current} fight ${boss.fight}`);
    const others = sim.state.enemies.actors.filter((a) => a.mode !== 'dead' && a.mode !== 'calm' && a !== boss);
    const all = [boss, ...others].filter((a) => a.mode !== 'dead');
    const m = me();
    // ---------------------------------------------------------------- danger first
    let flee: Vec2 | null = null;
    let urgent = false;
    if (o.dodge)
      for (const e of all) {
        if (e.mode !== 'windup' && e.mode !== 'attack') {
          missed(e);
          continue;
        }
        const def = enemyDefOf(sim.content, e)!;
        const atk = (e.attackIx ?? -1) >= 0 && def.attacks[e.attackIx!] ? def.attacks[e.attackIx!]! : def.attack;
        const c = centre(e);
        // a person needs a moment to see the warning
        if (missed(e) || (e.mode === 'windup' && atk.windup - e.timer < (o.react ?? 0.3))) continue;
        const soon = e.mode === 'attack' || e.timer < 0.25;
        // the rocks' own shadows are dodged below
        if (atk.kind === 'rocks') continue;
        if (atk.kind === 'roots') {
          const feet = { x: p.x, y: p.y - 3 };
          const near = (e.marks ?? []).filter((q) => Math.hypot(q.x - feet.x, q.y - feet.y) < (atk.burst ?? 10) + 10);
          if (!near.length) continue;
          // the heading that takes the feet farthest from every mark
          let best: Vec2 = { x: 0, y: 1 };
          let bestD = -1;
          for (let k = 0; k < 16; k++) {
            const d = inArena({ x: Math.cos((k / 16) * Math.PI * 2), y: Math.sin((k / 16) * Math.PI * 2) });
            const f = { x: feet.x + d.x * 30, y: feet.y + d.y * 30 };
            const md = Math.min(...(e.marks ?? []).map((q) => Math.hypot(q.x - f.x, q.y - f.y)));
            if (md > bestD) {
              bestD = md;
              best = d;
            }
          }
          flee = best;
          urgent ||= soon;
        } else if (atk.kind === 'charge' || atk.kind === 'sting') {
          const d = Math.hypot(m.x - c.x, m.y - c.y);
          if (d > atk.range + 40) continue;
          const side = (m.x - c.x) * -e.dir.y + (m.y - c.y) * e.dir.x;
          if (Math.abs(side) > 30 && e.mode === 'windup') continue;
          flee = inArena(side >= 0 ? { x: -e.dir.y, y: e.dir.x } : { x: e.dir.y, y: -e.dir.x });
          urgent ||= soon && d < atk.range + 10;
        } else {
          const d = Math.hypot(m.x - c.x, m.y - c.y);
          if (d > atk.range + def.radius + 26) continue;
          flee = inArena(unit({ x: m.x - c.x, y: m.y - c.y }));
          urgent ||= soon;
        }
      }
    // v0.4 stage 5: off the shadows of falling rocks
    if (o.dodge && !flee) {
      const feet = { x: p.x, y: p.y - 3 };
      const near = (sim.state.enemies.rocks ?? []).filter((r) => r.mapId === p.mapId && Math.hypot(r.x - feet.x, r.y - feet.y) < r.area + 10);
      if (near.length && rand() >= (o.slips ?? 0.3) / 4) {
        const r = near.reduce((a, b) => (Math.hypot(a.x - feet.x, a.y - feet.y) <= Math.hypot(b.x - feet.x, b.y - feet.y) ? a : b));
        flee = inArena(unit({ x: feet.x - r.x, y: feet.y - r.y }));
        urgent = r.t < 0.25;
      }
    }
    if (flee) {
      move(flee);
      if (urgent && sim.state.combat.dodgeCooldown <= 0 && !sim.state.combat.dodge && sim.state.energy.current > 5) sim.dispatch({ type: 'dodge', dir: flee });
      sim.step();
      continue;
    }
    // ---------------------------------------------------------------- the lamps (the Mayor)
    const bc = centre(boss);
    const dBoss = Math.hypot(m.x - bc.x, m.y - bc.y);
    const lit = !o.lamps || lightAt(sim, 'map.test', boss.x, boss.y - 10, { carried: false }).level >= 0.3;
    const dark = lamps().filter((l) => l.type === o.lamps?.object);
    if (o.dodge && o.lamps && dark.length && boss.mode !== 'tired') {
      const l = dark.reduce((a, b) => (Math.hypot(a.x - p.x, a.y - p.y) <= Math.hypot(b.x - p.x, b.y - p.y) ? a : b));
      const d = Math.hypot(l.x - p.x, l.y + 14 - p.y);
      if (d > 14) move({ x: l.x - p.x, y: l.y + 14 - p.y });
      else {
        move({ x: 0, y: 0 });
        sim.dispatch({ type: 'interact', tile: { x: Math.floor(l.x / T), y: Math.floor((l.y - 1) / T) } });
      }
      sim.step();
      continue;
    }
    // ---------------------------------------------------------------- strike
    const weaponReach = sim.content.weapons.byItem.get(o.weapon)!.reach! + enemyDefOf(sim.content, boss)!.radius;
    const helper = others.find((a) => a.mode !== 'windup' && Math.hypot(centre(a).x - m.x, centre(a).y - m.y) < 30);
    // tired, or just risen from the water (Vâlva): a blow lands in full
    const strikeBoss = !o.dodge || ((boss.mode === 'tired' || boss.mode === 'emerge') && lit);
    if (helper && !strikeBoss) {
      const c = centre(helper);
      move({ x: 0, y: 0 });
      sim.dispatch({ type: 'attack', dir: { x: c.x - m.x, y: c.y - m.y } });
    } else if (strikeBoss && boss.mode !== 'calm') {
      if (dBoss > weaponReach - 8) move(inArena({ x: bc.x - m.x, y: bc.y - m.y }));
      else move({ x: 0, y: 0 });
      if (dBoss < weaponReach - 3) sim.dispatch({ type: 'attack', dir: { x: bc.x - m.x, y: bc.y - m.y } });
    } else {
      // wait just outside its reach for it to show what it does next
      const want = 34;
      const away = unit({ x: m.x - bc.x, y: m.y - bc.y });
      if (dBoss < want - 10) move(inArena(away));
      else if (dBoss > want + 16) move(inArena({ x: -away.x, y: -away.y }));
      else move({ x: 0, y: 0 });
    }
    sim.step();
  }
  return { won, seconds: Math.round(t / 6) / 10, hurt, fainted, rolls, lowest };
}

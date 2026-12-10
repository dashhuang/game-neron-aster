/**
 * AutoPilot - 信息流里 AI 自己开飞机
 *
 * 每隔 0.08–0.25 秒（按 aiSkill）想一次：在飞机周围撒一圈候选点，
 * 对每个点估算未来 0.8 秒内会不会撞上敌弹 / 敌机（危险）、正上方有多少敌人能打（收益）、
 * 附近有没有经验星和修理包，挑分最高的点当目标，交给 InputSystem 以人手的速度飞过去。
 * 偶尔挑第二好的点（像人一样不完美），想的间隔也带一点随机。
 */

import { World } from '../core/ECS';
import { Transform } from '../components/Transform';
import { Velocity } from '../components/Velocity';
import { Collider } from '../components/Collider';
import { Tag } from '../components/Tag';
import { Health } from '../components/Health';
import { EnemyData } from '../components/EnemyData';
import { EntityType, GAME_HEIGHT, playRect } from '../config/constants';
import { gameData } from '../data/DataLoader';
import type { UpgradeOption } from '../systems/UpgradeSystem';

interface Body { x: number; y: number; vx: number; vy: number; r: number; w: number; elite?: boolean }

const TIMES = [0, 0.1, 0.2, 0.32, 0.45, 0.6, 0.8];

export class AutoPilot {
  private nextThink = 0;
  private target: { x: number; y: number } | null = null;
  /** 当前是否在「拖」（手指按着），给白色圆点用 */
  pressing = false;
  private calmFor = 0;
  private liftUntil = 0;

  reset(): void {
    this.nextThink = 0;
    this.target = null;
    this.pressing = false;
    this.calmFor = 0;
    this.liftUntil = 0;
  }

  /** 每帧调用；返回飞机目标点（世界坐标），没有就是原地 */
  update(world: World, now: number, delta: number, skill: number): { x: number; y: number } | null {
    if (now < this.nextThink && this.target) return this.target;
    const react = 0.07 + (1 - skill) * 0.22;
    this.nextThink = now + (react + Math.random() * 0.06) * 1000;

    let player: any;
    const bullets: Body[] = [];
    const enemies: Body[] = [];
    const goodies: Body[] = [];
    for (const e of world.entities) {
      if (!e.active) continue;
      const tag = e.getComponent<Tag>('Tag');
      if (!tag) continue;
      const t = e.getComponent<Transform>('Transform');
      if (!t) continue;
      const v = e.getComponent<Velocity>('Velocity');
      const c = e.getComponent<Collider>('Collider');
      const body: Body = { x: t.x, y: t.y, vx: v?.vx ?? 0, vy: v?.vy ?? 0, r: c?.radius ?? 8, w: 1 };
      switch (tag.value) {
        case EntityType.PLAYER: player = e; break;
        case EntityType.ENEMY_BULLET: bullets.push(body); break;
        case EntityType.ENEMY: {
          const data = e.getComponent<EnemyData>('EnemyData');
          const cfg = data ? gameData.getEnemy(data.configId) : undefined;
          body.elite = !!cfg?.elite;
          body.w = cfg?.elite ? 2.5 : 1;
          enemies.push(body);
          break;
        }
        case EntityType.XP_SHARD: body.w = 0.25; goodies.push(body); break;
        case EntityType.PICKUP: body.w = 1.5; goodies.push(body); break;
      }
    }
    if (!player) return null;
    const pt = player.getComponent('Transform') as Transform;
    const pr = player.getComponent('Collider') as Collider | undefined;
    const ph = player.getComponent('Health') as Health | undefined;
    const pRad = (pr?.radius ?? 20) * 0.55;
    const hpFrac = ph ? ph.current / ph.max : 1;
    const rect = playRect();
    const W = rect.right - rect.left;
    const H = rect.bottom - rect.top;
    const homeY = rect.bottom - Math.min(330, H * 0.3);

    // 候选点：横向 13 个，纵向 3 层（以飞机为中心），再加上当前位置
    const xs: number[] = [];
    for (let i = 0; i <= 12; i++) xs.push(rect.left + 26 + (W - 52) * (i / 12));
    const ys = [pt.y - 110, pt.y, pt.y + 110, homeY];
    const minY = rect.top + H * 0.42;
    const maxY = rect.bottom - Math.min(170, H * 0.16); // 观看时底部有标题说明，AI 别躲到字后面
    const cands: Array<{ x: number; y: number; s: number; d: number }> = [];

    for (const cx0 of [...xs, pt.x]) {
      for (const cy0 of ys) {
        const cx = cx0, cy = Math.max(minY, Math.min(maxY, cy0));
        const dist = Math.hypot(cx - pt.x, cy - pt.y);
        const travel = Math.max(0.05, dist / 650);
        let danger = 0;
        const check = (b: Body, weight: number, pad: number) => {
          for (const t of TIMES) {
            const f = Math.min(1, t / travel);
            const sx = pt.x + (cx - pt.x) * f, sy = pt.y + (cy - pt.y) * f;
            const bx = b.x + b.vx * t, by = b.y + b.vy * t;
            const d = Math.hypot(bx - sx, by - sy) - (b.r + pRad + pad);
            if (d < 0) danger += weight / (t + 0.2);
            else if (d < 30) danger += weight * 0.35 * (30 - d) / 30 / (t + 0.3);
          }
        };
        for (const b of bullets) {
          if (b.y > cy + 80 && b.vy > 0) continue;   // 已经飞过去了
          if (Math.abs(b.x - cx) > 260 && Math.abs(b.x - pt.x) > 260) continue;
          check(b, 1, 8);
        }
        for (const e of enemies) {
          if (Math.abs(e.x - cx) > 320 && Math.abs(e.x - pt.x) > 320) continue;
          check(e, e.elite ? 2.2 : 1.4, 14);
        }

        // 收益：正上方的敌人（越靠下越急），首领加倍
        let attack = 0;
        for (const e of enemies) {
          if (e.y > cy - 40 || e.y < -30) continue;
          const dx = (e.x - cx) / (34 + e.r);
          attack += Math.exp(-dx * dx) * e.w * (0.6 + e.y / GAME_HEIGHT);
        }
        let loot = 0;
        for (const g of goodies) {
          const d = Math.hypot(g.x - cx, g.y - cy);
          loot += g.w * Math.exp(-d / 140) * (g.w > 1 ? (1.6 - hpFrac) * 2 : 1);
        }
        const centre = Math.abs(cx - (rect.left + W / 2)) / W;
        const home = Math.abs(cy - homeY) / H;
        const s = attack * 1.6 + loot * 0.5 - danger * 2.6 - dist * 0.0008 - centre * 0.25 - home * 0.6;
        cands.push({ x: cx, y: cy, s, d: danger });
      }
    }
    cands.sort((a, b) => b.s - a.s);
    let pick = cands[0];
    // 不完美：没有危险时偶尔挑第二好的
    if (cands[1] && pick.d < 0.2 && Math.random() > skill + 0.06) pick = cands[1];

    // 小抖动，像手指
    const jitter = (1 - skill) * 14;
    this.target = { x: pick.x + (Math.random() - 0.5) * jitter, y: pick.y + (Math.random() - 0.5) * jitter };

    // 手指什么时候「按着」：在动 / 有危险时按着；平静一阵子会抬一下手
    const moving = Math.hypot(this.target.x - pt.x, this.target.y - pt.y) > 6;
    this.calmFor = moving || pick.d > 0.1 ? 0 : this.calmFor + delta;
    if (this.calmFor > 1.6 && now > this.liftUntil) {
      this.liftUntil = now + 500 + Math.random() * 500;
      this.calmFor = 0;
    }
    this.pressing = now >= this.liftUntil || moving;
    return this.target;
  }

  /** 选升级卡：偏好伤害 / 射速 / 散射 / 僚机，血少时偏好维修和加血 */
  chooseUpgrade(options: UpgradeOption[], hpFrac: number, skill: number): number {
    const pref: Record<string, number> = {
      split_shot: 9, damage_boost: 8, firerate_boost: 8, companion_drone: 7, pierce_add: 6,
      hp_boost: 5, repair: 3, chain_add: 5, speed_boost: 4, bullet_size_boost: 4,
      magnet_boost: 3, bullet_speed_boost: 3, xp_boost: 3,
    };
    let best = 0, bestS = -1e9;
    options.forEach((o, i) => {
      let s = pref[o.id] ?? 3;
      if (hpFrac < 0.45 && (o.id === 'repair' || o.id === 'hp_boost')) s += 8;
      s += Math.random() * (1 - skill) * 8;
      if (s > bestS) { bestS = s; best = i; }
    });
    return best;
  }
}

/**
 * NeonRenderer - 霓虹线框渲染工具
 * 创建霓虹辉光效果的几何体
 *
 * 性能：同一种形状 / 尺寸 / 颜色共用一个 GraphicsContext（几何只建一次、GPU 缓冲只传一次），
 * 每个实体只是一个轻量的 Graphics 外壳。原来每发子弹、每个粒子都重新描一遍几何，
 * 移动端上是掉帧和内存上涨的主要来源。
 * 受击闪白不再 clear() 重画（共享的几何不能改），而是临时换成同形状的白色 context。
 */

import { Graphics, GraphicsContext, Point } from 'pixi.js';
import { COLORS, RENDER_CONFIG } from '../config/constants';
import { ShapeFactory } from './ShapeFactory';

const cache = new Map<string, GraphicsContext>();
const flashOf = new Map<GraphicsContext, GraphicsContext>();

function cached(key: string, build: () => GraphicsContext): GraphicsContext {
  let ctx = cache.get(key);
  if (!ctx) {
    ctx = build();
    cache.set(key, ctx);
  }
  return ctx;
}

function q(n: number): number {
  return Math.round(n * 2) / 2;
}

function polygonContext(points: Point[], color: number, fillAlpha: number = 0.1, lineWidth: number = RENDER_CONFIG.LINE_WIDTH): GraphicsContext {
  const ctx = new GraphicsContext();
  if (fillAlpha > 0) {
    ctx.poly(points, true).fill({ color, alpha: fillAlpha });
  }
  ctx.poly(points, true).stroke({ width: lineWidth + 10, color, alpha: 0.13, join: 'round' });
  ctx.poly(points, true).stroke({ width: lineWidth + 4, color, alpha: 0.38, join: 'round' });
  ctx.poly(points, true).stroke({ width: lineWidth, color, alpha: 1, join: 'round' });
  return ctx;
}

/** 普通 context + 同形状的白色闪光 context */
function polygonWithFlash(key: string, points: Point[], color: number, fillAlpha?: number): GraphicsContext {
  const ctx = cached(key, () => polygonContext(points, color, fillAlpha));
  if (!flashOf.has(ctx)) {
    flashOf.set(ctx, polygonContext(points, 0xffffff, 0.35, RENDER_CONFIG.LINE_WIDTH + 1));
  }
  return ctx;
}

export class NeonRenderer {
  /** 受击时临时换上的白色 context（没有就返回 undefined） */
  static flashContextFor(ctx: GraphicsContext): GraphicsContext | undefined {
    return flashOf.get(ctx);
  }

  /**
   * 绘制线框多边形（保留原接口，给调试界面等非共享场景用）
   */
  static drawPolygon(
    graphics: Graphics,
    points: Point[],
    color: number,
    lineWidth: number = RENDER_CONFIG.LINE_WIDTH,
    addGlow: boolean = true
  ): Graphics {
    graphics.clear();
    if (addGlow) {
      graphics.poly(points, true).stroke({ width: lineWidth + 10, color, alpha: 0.15 });
      graphics.poly(points, true).stroke({ width: lineWidth + 4, color, alpha: 0.4 });
    }
    graphics.poly(points, true).stroke({ width: lineWidth, color, alpha: 1 });
    return graphics;
  }

  /**
   * 创建玩家飞船（霓虹蓝箭头 + 引擎光）
   */
  static createPlayer(size: number = 20): Graphics {
    const points = ShapeFactory.createArrow(size);
    const ctx = polygonWithFlash(`player:${q(size)}`, points, COLORS.PLAYER, 0.18);
    return new Graphics(ctx);
  }

  /** 引擎尾焰（加在玩家身后，单独一个对象，方便做闪烁） */
  static createThruster(size: number = 20): Graphics {
    const ctx = cached(`thruster:${q(size)}`, () => {
      const c = new GraphicsContext();
      c.ellipse(0, size * 0.95, size * 0.32, size * 0.75).fill({ color: COLORS.NEON_CYAN, alpha: 0.18 });
      c.ellipse(0, size * 0.8, size * 0.16, size * 0.42).fill({ color: 0xffffff, alpha: 0.55 });
      return c;
    });
    return new Graphics(ctx);
  }

  /**
   * 创建玩家子弹（浅蓝光束）
   */
  static createPlayerBullet(size: number = 6): Graphics {
    const s = q(size);
    const ctx = cached(`pbullet:${s}`, () => {
      const c = new GraphicsContext();
      const w = s * 1.15, h = s * 3.4;
      c.roundRect(-w, -h * 0.6, w * 2, h * 1.2, w).fill({ color: COLORS.PLAYER_BULLET, alpha: 0.22 });
      c.roundRect(-w * 0.55, -h * 0.5, w * 1.1, h, w * 0.55).fill({ color: COLORS.PLAYER_BULLET, alpha: 0.9 });
      c.roundRect(-w * 0.25, -h * 0.42, w * 0.5, h * 0.84, w * 0.25).fill({ color: 0xffffff, alpha: 1 });
      return c;
    });
    return new Graphics(ctx);
  }

  /**
   * 创建僚机子弹（淡青圆形）
   */
  static createCompanionBullet(size: number = 6): Graphics {
    const s = q(size);
    const ctx = cached(`cbullet:${s}`, () => {
      const c = new GraphicsContext();
      c.circle(0, 0, s + 4).fill({ color: COLORS.COMPANION_BULLET, alpha: 0.2 });
      c.circle(0, 0, s).fill({ color: COLORS.COMPANION_BULLET, alpha: 1 });
      c.circle(0, 0, s * 0.45).fill({ color: 0xffffff, alpha: 0.9 });
      return c;
    });
    return new Graphics(ctx);
  }

  /** 敌人子弹：白芯 + 彩色光圈，小屏上也一眼能看清 */
  static createEnemyBullet(size: number, color: number): Graphics {
    const s = q(size);
    const ctx = cached(`ebullet:${s}:${color}`, () => {
      const c = new GraphicsContext();
      c.circle(0, 0, s * 1.9).fill({ color, alpha: 0.22 });
      c.circle(0, 0, s * 1.15).fill({ color, alpha: 1 });
      c.circle(0, 0, s * 0.55).fill({ color: 0xffffff, alpha: 1 });
      return c;
    });
    return new Graphics(ctx);
  }

  /**
   * 创建六边形敌人
   */
  static createHexEnemy(size: number = 16, color: number = COLORS.ENEMY_HEXAGON): Graphics {
    const points = ShapeFactory.createHexagon(size);
    return new Graphics(polygonWithFlash(`hex:${q(size)}:${color}`, points, color));
  }

  /**
   * 创建箭头敌人（三角形）
   */
  static createArrowEnemy(size: number = 12, color: number = COLORS.ENEMY_TRIANGLE): Graphics {
    const points = ShapeFactory.createTriangle(size);
    return new Graphics(polygonWithFlash(`tri:${q(size)}:${color}`, points, color));
  }

  /** 菱形敌人（以前临时用六边形代替） */
  static createDiamondEnemy(size: number, color: number): Graphics {
    const points = ShapeFactory.createDiamond(size * 1.1, size * 1.6);
    return new Graphics(polygonWithFlash(`dia:${q(size)}:${color}`, points, color, 0.14));
  }

  /** 星形敌人 */
  static createStarEnemy(size: number, color: number): Graphics {
    const points = ShapeFactory.createStar(size, size * 0.55, 5);
    return new Graphics(polygonWithFlash(`star:${q(size)}:${color}`, points, color, 0.14));
  }

  /** 精英 / 首领：双层六边形 + 核心 */
  static createWardenEnemy(size: number, color: number): Graphics {
    const key = `warden:${q(size)}:${color}`;
    const build = (c: number, white: boolean) => {
      const ctx = new GraphicsContext();
      const outer = ShapeFactory.createHexagon(size);
      const inner = ShapeFactory.createHexagon(size * 0.58);
      ctx.poly(outer, true).fill({ color: c, alpha: white ? 0.3 : 0.12 });
      for (const pts of [outer, inner]) {
        ctx.poly(pts, true).stroke({ width: 16, color: c, alpha: 0.12 });
        ctx.poly(pts, true).stroke({ width: 8, color: c, alpha: 0.35 });
        ctx.poly(pts, true).stroke({ width: 4, color: c, alpha: 1 });
      }
      ctx.circle(0, 0, size * 0.2).fill({ color: white ? 0xffffff : COLORS.NEON_MAGENTA, alpha: 1 });
      ctx.circle(0, 0, size * 0.32).stroke({ width: 3, color: 0xffffff, alpha: 0.8 });
      return ctx;
    };
    const ctx = cached(key, () => build(color, false));
    if (!flashOf.has(ctx)) flashOf.set(ctx, build(0xffffff, true));
    return new Graphics(ctx);
  }

  /**
   * 创建经验碎片（金色五角星）
   */
  static createXPShard(size: number = 5): Graphics {
    const ctx = cached(`xp:${q(size)}`, () => {
      const c = new GraphicsContext();
      const star = (radius: number) => {
        const points: number[] = [];
        for (let i = 0; i < 10; i++) {
          const angle = (i * Math.PI / 5) - Math.PI / 2;
          const r = i % 2 === 0 ? radius : radius * 0.6;
          points.push(Math.cos(angle) * r, Math.sin(angle) * r);
        }
        return points;
      };
      c.poly(star(size * 1.6)).fill({ color: COLORS.XP_SHARD, alpha: 0.2 });
      c.poly(star(size * 1.3)).fill({ color: COLORS.XP_SHARD, alpha: 0.4 });
      c.poly(star(size)).fill({ color: 0xffff88, alpha: 1 });
      c.poly(star(size)).stroke({ color: COLORS.XP_SHARD, width: 1.5, alpha: 0.9 });
      return c;
    });
    return new Graphics(ctx);
  }

  /** 修理包（绿色十字） */
  static createHealOrb(size: number = 12): Graphics {
    const ctx = cached(`heal:${q(size)}`, () => {
      const c = new GraphicsContext();
      const a = size * 0.36, b = size;
      c.circle(0, 0, size * 1.5).fill({ color: COLORS.HEAL, alpha: 0.14 });
      c.circle(0, 0, size * 1.15).stroke({ width: 2, color: COLORS.HEAL, alpha: 0.8 });
      c.rect(-a, -b * 0.8, a * 2, b * 1.6).fill({ color: COLORS.HEAL, alpha: 1 });
      c.rect(-b * 0.8, -a, b * 1.6, a * 2).fill({ color: COLORS.HEAL, alpha: 1 });
      c.rect(-a * 0.45, -b * 0.6, a * 0.9, b * 1.2).fill({ color: 0xffffff, alpha: 0.9 });
      return c;
    });
    return new Graphics(ctx);
  }

  /** 爆炸粒子：圆点或光线（按颜色共用） */
  static particleContext(kind: 'dot' | 'line', color: number, lineLen: number, lineWidth: number, glowWidth: number, glowAlpha: number): GraphicsContext {
    return cached(`p:${kind}:${color}:${q(lineLen)}:${lineWidth}:${glowWidth}:${glowAlpha}`, () => {
      const c = new GraphicsContext();
      if (kind === 'dot') {
        c.circle(0, 0, 5).fill({ color, alpha: 1 });
        c.circle(0, 0, 2.5).fill({ color: 0xffffff, alpha: 0.5 });
      } else {
        c.moveTo(0, 0).lineTo(lineLen, 0).stroke({ width: glowWidth, color, alpha: glowAlpha, cap: 'round' });
        c.moveTo(0, 0).lineTo(lineLen, 0).stroke({ width: lineWidth, color, alpha: 1, cap: 'round' });
      }
      return c;
    });
  }

  /** 冲击波圆环 */
  static ringContext(color: number): GraphicsContext {
    return cached(`ring:${color}`, () => {
      const c = new GraphicsContext();
      c.circle(0, 0, 10).stroke({ width: 3, color, alpha: 0.9 });
      c.circle(0, 0, 10).stroke({ width: 8, color, alpha: 0.25 });
      return c;
    });
  }

  /**
   * 创建虚拟摇杆（已废弃，保留接口）
   */
  static createJoystick(outerRadius: number, innerRadius: number): { outer: Graphics, inner: Graphics } {
    const outer = new Graphics();
    outer.circle(0, 0, outerRadius);
    outer.stroke({ width: 3, color: COLORS.UI_PRIMARY, alpha: 0.4 });
    const inner = new Graphics();
    inner.circle(0, 0, innerRadius);
    inner.fill({ color: COLORS.UI_PRIMARY, alpha: 0.6 });
    return { outer, inner };
  }

  /**
   * 创建僚机（小箭头）
   */
  static createCompanion(size: number, color: number = COLORS.COMPANION): Graphics {
    const points = ShapeFactory.createArrow(size);
    return new Graphics(polygonWithFlash(`comp:${q(size)}:${color}`, points, color, 0.15));
  }
}

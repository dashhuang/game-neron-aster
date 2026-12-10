/**
 * ParticleEffect 实体工厂
 * 创建各种粒子效果
 *
 * 粒子共用 NeonRenderer 缓存的 GraphicsContext（按颜色），不再每颗粒子重新描几何；
 * 场上实体太多时自动减半，保移动端帧率。
 */

import { World } from '../core/ECS';
import { Container, Graphics } from 'pixi.js';
import { createTransform } from '../components/Transform';
import { createVelocity } from '../components/Velocity';
import { createRender } from '../components/Render';
import { createParticle } from '../components/Particle';
import { createTag } from '../components/Tag';
import { LAYERS, SCALE_FACTOR } from '../config/constants';
import { getExplosionConfig } from '../config/particleConfig';
import { NeonRenderer } from '../graphics/NeonRenderer';

/** 场上实体越多，粒子越省 */
function budget(world: World, count: number): number {
  const n = world.entities.length;
  if (n > 520) return Math.max(3, Math.round(count * 0.35));
  if (n > 380) return Math.max(4, Math.round(count * 0.6));
  return count;
}

/**
 * 创建爆炸粒子效果
 * @param explosionType 爆炸类型：'explosion_small', 'explosion', 'explosion_large'
 * @param count 粒子数量（可选，覆盖预设）
 */
export function createExplosion(
  world: World,
  stage: Container,
  x: number,
  y: number,
  color: number,
  explosionType: string = 'explosion',
  count?: number
): void {
  const config = getExplosionConfig(explosionType);
  const particleCount = budget(world, count || config.COUNT);
  const lineLen = 10 * config.LINE_LENGTH_MULTIPLIER;
  const big = explosionType === 'explosion_large' || explosionType === 'explosion';

  for (let i = 0; i < particleCount; i++) {
    const entity = world.createEntity();
    const angle = (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * 0.3;
    const speed = config.SPEED_MIN + Math.random() * (config.SPEED_MAX - config.SPEED_MIN);
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;

    const kind = Math.random() > 0.5 ? 'dot' : 'line';
    const sprite = new Graphics(NeonRenderer.particleContext(kind, color, lineLen, config.LINE_WIDTH, config.GLOW_WIDTH, config.GLOW_ALPHA));
    sprite.blendMode = 'add';
    stage.addChild(sprite);

    const particleSize = config.SIZE_MIN + Math.random() * (config.SIZE_MAX - config.SIZE_MIN);
    const initialScale = particleSize / 10;
    entity.addComponent(createTransform(x, y, Math.atan2(vy, vx), initialScale));
    entity.addComponent(createVelocity(vx, vy));
    entity.addComponent(createRender(sprite, LAYERS.EFFECTS_FRONT));

    const lifetime = config.LIFETIME_MIN + Math.random() * (config.LIFETIME_MAX - config.LIFETIME_MIN);
    const startScale = big ? initialScale * 0.5 : initialScale;
    const endScale = big ? initialScale * 2.0 : initialScale * 0.1;
    entity.addComponent(createParticle(lifetime, 1.0, true, startScale, endScale, 'add'));
    entity.addComponent(createTag('particle' as any));
  }
}

/** 冲击波：一个从小到大、渐隐的圆环 */
export function createShockwave(world: World, stage: Container, x: number, y: number, color: number, radius: number, lifetime: number = 0.35): void {
  const entity = world.createEntity();
  const sprite = new Graphics(NeonRenderer.ringContext(color));
  sprite.blendMode = 'add';
  stage.addChild(sprite);
  entity.addComponent(createTransform(x, y, 0, 0.2));
  entity.addComponent(createVelocity(0, 0));
  entity.addComponent(createRender(sprite, LAYERS.EFFECTS_FRONT));
  entity.addComponent(createParticle(lifetime, 1.0, true, 0.2, radius / 10, 'add'));
  entity.addComponent(createTag('particle' as any));
}

/** 命中火花：几颗很快消失的小点 */
export function createHitSparks(world: World, stage: Container, x: number, y: number, color: number, count: number = 3): void {
  const n = budget(world, count);
  if (world.entities.length > 520) return;
  for (let i = 0; i < n; i++) {
    const entity = world.createEntity();
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const speed = 120 + Math.random() * 160;
    const sprite = new Graphics(NeonRenderer.particleContext('dot', color, 0, 0, 0, 0));
    sprite.blendMode = 'add';
    stage.addChild(sprite);
    const scale = (0.5 + Math.random() * 0.4) * SCALE_FACTOR * 0.5;
    entity.addComponent(createTransform(x, y, 0, scale));
    entity.addComponent(createVelocity(Math.cos(angle) * speed, Math.sin(angle) * speed));
    entity.addComponent(createRender(sprite, LAYERS.EFFECTS_FRONT));
    entity.addComponent(createParticle(0.16 + Math.random() * 0.1, 1.0, true, scale, scale * 0.2, 'add'));
    entity.addComponent(createTag('particle' as any));
  }
}

/**
 * 创建碎片飞溅效果（简化版）
 */
export function createDebris(
  world: World,
  stage: Container,
  x: number,
  y: number,
  color: number,
  count: number = 6
): void {
  for (let i = 0; i < budget(world, count); i++) {
    const entity = world.createEntity();
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 120;
    const sprite = new Graphics(NeonRenderer.particleContext('dot', color, 0, 0, 0, 0));
    stage.addChild(sprite);
    const scale = ((1 + Math.random() * 2) * SCALE_FACTOR) / 10;
    entity.addComponent(createTransform(x, y, angle, scale));
    entity.addComponent(createVelocity(Math.cos(angle) * speed, Math.sin(angle) * speed));
    entity.addComponent(createRender(sprite, LAYERS.EFFECTS_BACK));
    entity.addComponent(createParticle(0.3 + Math.random() * 0.2, 0.8, true, scale, scale * 0.5, 'normal'));
    entity.addComponent(createTag('particle' as any));
  }
}

/**
 * HealthSystem - 生命值系统
 * 处理伤害事件，管理死亡
 *
 * 改动：玩家受击后有短暂无敌（闪烁），不会被一串子弹同帧打空；
 * 受击闪白改为换 context（见 HitFlash）。
 */

import { System, World, Events } from '../core/ECS';
import { Graphics } from 'pixi.js';
import { Health } from '../components/Health';
import { Tag } from '../components/Tag';
import { Render } from '../components/Render';
import { HitFlash, createHitFlash } from '../components/HitFlash';
import { EntityType } from '../config/constants';
import { NeonRenderer } from '../graphics/NeonRenderer';

/** 玩家受击后的无敌时间（秒） */
export const PLAYER_INVULN = 0.7;

export class HealthSystem extends System {
  private isInitialized = false;

  handleDamage(world: World, data: any): void {
    const target = world.entities.find(e => e.id === data.targetId);
    if (!target || !target.active) return;

    const health = target.getComponent<Health>('Health');
    if (!health) return;
    const tag = target.getComponent<Tag>('Tag');
    const isPlayer = tag?.value === EntityType.PLAYER;

    if (isPlayer) {
      if ((health.invuln ?? 0) > 0 || health.god) return;
      health.invuln = PLAYER_INVULN;
      world.eventBus.emit('player_hurt', { damage: data.damage, hp: health.current - data.damage, max: health.max });
    }

    health.current -= data.damage;

    if (health.current <= 0) {
      world.eventBus.emit(Events.DEATH, {
        entityId: target.id,
        entity: target,
      });
      target.destroy();
      return;
    }

    // 受击闪白
    const render = target.getComponent<Render>('Render');
    if (render && render.sprite instanceof Graphics) {
      const g = render.sprite as Graphics;
      const existing = target.getComponent<HitFlash>('HitFlash');
      if (existing) {
        existing.elapsed = 0;
      } else {
        const white = NeonRenderer.flashContextFor(g.context);
        if (white) {
          target.addComponent(createHitFlash(isPlayer ? 0.12 : 0.07, g.context, 1));
          g.context = white;
        }
      }
    }
  }

  update(world: World, delta: number): void {
    if (!this.isInitialized) {
      world.eventBus.on(Events.DAMAGE, (data) => this.handleDamage(world, data));
      this.isInitialized = true;
    }
    // 玩家无敌计时 + 闪烁
    for (const e of world.entities) {
      if (!e.active) continue;
      const tag = e.getComponent<Tag>('Tag');
      if (!tag || tag.value !== EntityType.PLAYER) continue;
      const health = e.getComponent<Health>('Health');
      const render = e.getComponent<Render>('Render');
      if (!health) continue;
      if ((health.invuln ?? 0) > 0) {
        health.invuln = Math.max(0, (health.invuln ?? 0) - delta);
        if (render) render.sprite.alpha = health.invuln > 0 ? (Math.floor(health.invuln * 18) % 2 ? 0.35 : 1) : 1;
      }
    }
  }
}

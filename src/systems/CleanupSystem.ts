/**
 * CleanupSystem - 清理系统
 * 移除超出屏幕的实体和显示对象（敌人顶部留出进场排队的空间，底部固定边距）
 */

import { System, World } from '../core/ECS';
import { Transform } from '../components/Transform';
import { Render } from '../components/Render';
import { Tag } from '../components/Tag';
import { GAME_WIDTH, GAME_HEIGHT, SCALE_FACTOR, EntityType } from '../config/constants';
import { Container } from 'pixi.js';

export class CleanupSystem extends System {
  constructor(_stage: Container) {
    super();
  }
  
  update(world: World, _delta: number): void {
    const entities = this.query(world, 'Transform', 'Tag');
    const baseMargin = 100 * SCALE_FACTOR;

    for (const entity of entities) {
      const transform = entity.getComponent<Transform>('Transform');
      const tag = entity.getComponent<Tag>('Tag');
      if (!transform || !tag) continue;
      if (tag.value === EntityType.PLAYER) continue;

      // 敌人从屏幕上方很远处排队进场，所以顶部放得很宽；
      // 原来的「按最远敌人动态扩展底部边界」会让飞出底部的敌人永远不被清理（边界跟着它跑），
      // 无尽模式里越积越多，顶满同屏上限后就不再刷怪了。这里底部只用固定边距。
      const isEnemy = tag.value === EntityType.ENEMY;
      const topMargin = isEnemy ? 1400 * SCALE_FACTOR : baseMargin;

      const outOfBounds =
        transform.x < -baseMargin ||
        transform.x > GAME_WIDTH + baseMargin ||
        transform.y < -topMargin ||
        transform.y > GAME_HEIGHT + baseMargin;

      if (outOfBounds) {
        const render = entity.getComponent<Render>('Render');
        if (render && render.sprite && render.sprite.parent) {
          render.sprite.parent.removeChild(render.sprite);
        }
        entity.destroy();
      }
    }
  }
}


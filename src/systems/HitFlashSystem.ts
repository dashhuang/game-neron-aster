/**
 * HitFlashSystem - 受击闪白系统
 * 到时间把白色 context 换回原样
 */

import { System, World } from '../core/ECS';
import { Graphics } from 'pixi.js';
import { HitFlash } from '../components/HitFlash';
import { Render } from '../components/Render';

export class HitFlashSystem extends System {
  update(world: World, delta: number): void {
    const entities = this.query(world, 'HitFlash', 'Render');
    for (const entity of entities) {
      const flash = entity.getComponent<HitFlash>('HitFlash')!;
      const render = entity.getComponent<Render>('Render')!;
      flash.elapsed += delta;
      if (flash.elapsed >= flash.duration) {
        if (flash.restore && render.sprite instanceof Graphics) {
          (render.sprite as Graphics).context = flash.restore;
        }
        entity.removeComponent('HitFlash');
      }
    }
  }
}

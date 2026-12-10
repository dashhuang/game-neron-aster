/**
 * CameraSystem - 摄像机系统
 * 处理屏幕震动和特效
 */

import { System, World, Events } from '../core/ECS';
import { Container } from 'pixi.js';
import { EntityType } from '../config/constants';

export class CameraSystem extends System {
  private stage: Container;
  private shakeIntensity: number = 0;
  private shakeDecay: number = 0.88; // 震动衰减系数
  /** 震屏强度（prefers-reduced-motion 时调小） */
  static strength = 1;
  
  constructor(world: World, stage: Container) {
    super();
    this.stage = stage;
    this.bindEvents(world);
  }

  update(_world: World, _delta: number): void {
    // 如果没有震动，重置位置并跳过
    if (this.shakeIntensity < 0.5) {
      this.stage.x = 0;
      this.stage.y = 0;
      this.shakeIntensity = 0;
      return;
    }

    // 随机震动位移
    const offsetX = (Math.random() - 0.5) * 2 * this.shakeIntensity;
    const offsetY = (Math.random() - 0.5) * 2 * this.shakeIntensity;

    this.stage.x = offsetX;
    this.stage.y = offsetY;

    // 衰减震动
    this.shakeIntensity *= this.shakeDecay;
  }

  private bindEvents(world: World): void {
    // 原来每发子弹都震 2 像素（每秒好几次），画面一直在抖、看不清弹幕；现在射击不震。
    world.eventBus.on(Events.DEATH, (data) => {
      const entity = data?.entity;
      if (!entity) return;
      const tag = entity.getComponent('Tag') as any;
      if (tag?.value === EntityType.PLAYER) {
        this.addShake(18);
        return;
      }
      if (tag?.value === EntityType.ENEMY) {
        const isBoss = !!entity.getComponent('BossData') || !!entity.getComponent('EnemyData')?.elite;
        this.addShake(isBoss ? 20 : 3);
      }
    });
    world.eventBus.on('player_hurt', () => this.addShake(10));
    world.eventBus.on('shake', (d: any) => this.addShake(d?.amount ?? 6));
  }

  private addShake(amount: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, amount * CameraSystem.strength);
  }
}


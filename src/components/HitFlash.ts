/**
 * HitFlash 组件 - 受击闪白
 * 受击时把精灵的 GraphicsContext 临时换成同形状的白色版本，到时间再换回来。
 * （原来是每帧 clear() 后重画部分边，和共享几何不兼容，也更费。）
 */

import { Component } from '../core/ECS';
import { GraphicsContext } from 'pixi.js';

export interface HitFlash extends Component {
  type: 'HitFlash';
  duration: number;               // 闪烁持续时间
  elapsed: number;                // 已经过的时间
  restore: GraphicsContext | null; // 原来的 context
  baseScale: number;              // 受击时轻微放大，结束时回到这个缩放
}

export function createHitFlash(duration: number = 0.08, restore: GraphicsContext | null = null, baseScale: number = 1): HitFlash {
  return {
    type: 'HitFlash',
    duration,
    elapsed: 0,
    restore,
    baseScale,
  };
}

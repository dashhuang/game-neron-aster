/**
 * Health 组件 - 生命值
 */

import { Component } from '../core/ECS';

export interface Health extends Component {
  type: 'Health';
  current: number;
  max: number;
  invuln?: number;   // 剩余无敌时间（秒，玩家受击后）
  god?: boolean;     // 调试：不掉血
}

export function createHealth(max: number): Health {
  return {
    type: 'Health',
    current: max,
    max,
  };
}


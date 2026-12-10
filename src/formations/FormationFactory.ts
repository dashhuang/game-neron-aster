/**
 * FormationFactory - 编队工厂
 * 创建各种敌人生成编队
 */

import { Formation, FormationParams } from '../data/types/FormationConfig';
import { playRect } from '../config/constants';

/** 编队横向范围：玩法区（去掉外壳右侧栏），两边留边，免得敌人一半在屏幕外 */
function span(): { left: number; width: number } {
  const pr = playRect();
  const margin = 34;
  return { left: pr.left + margin, width: Math.max(120, pr.right - pr.left - margin * 2) };
}

/**
 * 随机编队
 */
class RandomFormation implements Formation {
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    
    for (let i = 0; i < count; i++) {
      positions.push({
        x: span().left + Math.random() * span().width,
        y: -50 - Math.random() * 100
      });
    }
    
    return positions;
  }
}

/**
 * 直线编队
 */
class LineFormation implements Formation {
  constructor(private params?: FormationParams) {}
  
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    const { left, width } = span();
    const spacing = Math.min(this.params?.spacing || 1e9, width / Math.max(1, count - 1 || 1));
    const total = spacing * (count - 1);
    const start = left + (width - total) / 2;
    
    for (let i = 0; i < count; i++) {
      positions.push({
        x: start + spacing * i,
        y: -50
      });
    }
    
    return positions;
  }
}

/**
 * 纵向编队（单列）
 */
class ColumnFormation implements Formation {
  constructor(private params?: FormationParams) {}
  
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    const x = this.params?.x ?? span().left + span().width / 2;
    const spacing = this.params?.spacing ?? 60;
    const startY = this.params?.y ?? -50;
    
    for (let i = 0; i < count; i++) {
      positions.push({
        x,
        y: startY - i * spacing
      });
    }
    
    return positions;
  }
}

/**
 * V字编队
 */
class VFormation implements Formation {
  constructor(private params?: FormationParams) {}
  
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    const { left, width } = span();
    const center = left + width / 2;
    const spread = Math.min(this.params?.spacing || 80, width / Math.max(1, count - 1));
    const angle = this.params?.angle || 30; // 每边离中心的偏移高度
    
    for (let i = 0; i < count; i++) {
      const offset = i - (count - 1) / 2;
      positions.push({
        x: center + offset * spread,
        y: -50 - Math.abs(offset) * angle
      });
    }
    
    return positions;
  }
}

/**
 * 圆形编队
 */
class CircleFormation implements Formation {
  constructor(private params?: FormationParams) {}
  
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    const { left, width } = span();
    const center = { x: left + width / 2, y: -100 };
    const radius = Math.min(this.params?.radius || 150, width / 2);
    
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count;
      positions.push({
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius
      });
    }
    
    return positions;
  }
}

/**
 * 波浪编队
 */
class WaveFormation implements Formation {
  constructor(private params?: FormationParams) {}
  
  getPositions(count: number): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    const { left, width } = span();
    const spacing = width / (count + 1);
    const amplitude = this.params?.amplitude || 50;
    const frequency = this.params?.frequency || 2;
    
    for (let i = 0; i < count; i++) {
      const x = left + spacing * (i + 1);
      const phase = (i / count) * Math.PI * 2 * frequency;
      const y = -50 + Math.sin(phase) * amplitude;
      
      positions.push({ x, y });
    }
    
    return positions;
  }
}

/**
 * 编队工厂
 */
export class FormationFactory {
  static create(type: string, params?: FormationParams): Formation {
    switch (type) {
      case 'line':
        return new LineFormation(params);
      case 'column':
        return new ColumnFormation(params);
      case 'v_shape':
        return new VFormation(params);
      case 'circle':
        return new CircleFormation(params);
      case 'wave':
        return new WaveFormation(params);
      case 'random':
      default:
        return new RandomFormation();
    }
  }
}


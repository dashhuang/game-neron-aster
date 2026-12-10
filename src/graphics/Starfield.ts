/**
 * Starfield - 铺满全屏的滚动星空 + 霓虹网格
 * 三层视差星星 + 一层缓慢下移的网格线，全部是 TilingSprite（每层一次绘制）。
 * 底色是页面 CSS 渐变（画布透明），任何宽高比都铺满，不留边。
 */

import { Container, Graphics, Renderer, Texture, TilingSprite } from 'pixi.js';

interface Layer {
  sprite: TilingSprite;
  speed: number;
}

export class Starfield {
  readonly container = new Container();
  private layers: Layer[] = [];
  private grid?: TilingSprite;
  private gridSpeed = 70;
  /** 速度倍率（暂停 / 结算时放慢） */
  speedMul = 1;

  constructor(renderer: Renderer) {
    const specs = [
      { count: 70, size: [0.6, 1.2], alpha: [0.15, 0.45], speed: 18 },
      { count: 36, size: [1.0, 1.8], alpha: [0.3, 0.7], speed: 46 },
      { count: 14, size: [1.6, 2.6], alpha: [0.55, 0.95], speed: 110 },
    ];
    for (const spec of specs) {
      const tex = this.starTexture(renderer, spec.count, spec.size, spec.alpha);
      const sprite = new TilingSprite({ texture: tex, width: 100, height: 100 });
      this.container.addChild(sprite);
      this.layers.push({ sprite, speed: spec.speed });
    }
    const g = new Graphics();
    const cell = 90;
    g.rect(0, 0, cell, cell).fill({ color: 0x000000, alpha: 0 });
    g.moveTo(0, 0).lineTo(cell, 0).stroke({ width: 1, color: 0x00b8ff, alpha: 0.07 });
    g.moveTo(0, 0).lineTo(0, cell).stroke({ width: 1, color: 0xff0088, alpha: 0.05 });
    const gridTex = renderer.generateTexture({ target: g, resolution: 1 });
    this.grid = new TilingSprite({ texture: gridTex, width: 100, height: 100 });
    this.container.addChildAt(this.grid, 0);
  }

  private starTexture(renderer: Renderer, count: number, size: number[], alpha: number[]): Texture {
    const S = 512;
    const g = new Graphics();
    g.rect(0, 0, S, S).fill({ color: 0x000000, alpha: 0 });
    const tints = [0xffffff, 0xbfe9ff, 0xffd6ef, 0xd8c8ff];
    for (let i = 0; i < count; i++) {
      const r = size[0] + Math.random() * (size[1] - size[0]);
      const a = alpha[0] + Math.random() * (alpha[1] - alpha[0]);
      const x = r + Math.random() * (S - 2 * r);
      const y = r + Math.random() * (S - 2 * r);
      g.circle(x, y, r).fill({ color: tints[i % tints.length], alpha: a });
    }
    return renderer.generateTexture({ target: g, resolution: 1 });
  }

  resize(width: number, height: number): void {
    for (const l of this.layers) {
      l.sprite.width = width;
      l.sprite.height = height;
    }
    if (this.grid) {
      this.grid.width = width;
      this.grid.height = height;
    }
  }

  update(delta: number): void {
    const m = this.speedMul;
    for (const l of this.layers) {
      l.sprite.tilePosition.y = (l.sprite.tilePosition.y + l.speed * delta * m) % 512;
    }
    if (this.grid) this.grid.tilePosition.y = (this.grid.tilePosition.y + this.gridSpeed * delta * m) % 90;
  }
}

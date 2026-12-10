/**
 * InputSystem - 输入系统
 * 键盘、触屏 / 鼠标拖动、AI 驾驶，统一成「飞机要去的目标点」
 *
 * 触屏改成相对拖动：手指在屏幕任意位置按下拖动，飞机跟着手指的位移走（1.35 倍），
 * 手指不会挡住飞机，也不会一按下飞机就瞬移到手指上方。
 * （原来是「绝对跟随」：飞机以固定 280 速度追向手指上方 104 像素，手感拖沓，拖到屏幕底边时飞机上不去。）
 */

import { System, World } from '../core/ECS';
import { Velocity } from '../components/Velocity';
import { Transform } from '../components/Transform';
import { Tag } from '../components/Tag';
import { VIEW, playRect } from '../config/constants';
import { PlayerStats } from '../components/PlayerStats';
import { LevelManager } from '../managers/LevelManager';

const DRAG_GAIN = 1.35;          // 手指位移 → 飞机位移
const KEY_SPEED = 430;           // 键盘移动速度（世界单位/秒）
const FOLLOW = 22;               // 追目标的灵敏度（越大越跟手）
const MAX_SPEED_TOUCH = 2400;    // 跟手时的速度上限
const MAX_SPEED_AI = 760;        // AI 驾驶的速度上限（像人，不瞬移）

export type InputSource = 'human' | 'ai';

export class InputSystem extends System {
  private keys: Set<string> = new Set();
  private pointerId: number | null = null;
  private last: { x: number; y: number } | null = null;
  private target: { x: number; y: number } | null = null;
  private pendingDelta = { x: 0, y: 0 };
  private element: HTMLElement | null = null;

  /** 谁在开：human = 键盘 / 触屏，ai = 自动驾驶 */
  source: InputSource = 'human';
  /** 人类输入是否生效（看 AI 玩时为 false） */
  humanEnabled = true;
  /** AI 给的目标点（世界坐标） */
  aiTarget: { x: number; y: number } | null = null;
  /** 有人类操作时回调（信息流里用来发 activity、接手等） */
  onHumanInput?: (kind: 'down' | 'move' | 'key') => void;
  /** 当前是否有手指 / 鼠标按着 */
  get dragging(): boolean {
    return this.pointerId !== null;
  }

  constructor() {
    super();
    this.updateWhenPaused = true;
    this.setupKeyboard();
  }

  /** 把指针事件绑到画布上（只有画布上的按下才算操控，按钮、卡片不算） */
  attach(el: HTMLElement): void {
    this.element = el;
    el.addEventListener('pointerdown', (e) => {
      if (!this.humanEnabled) return;
      if (this.pointerId !== null && this.pointerId !== e.pointerId) return;
      this.pointerId = e.pointerId;
      this.last = { x: e.clientX, y: e.clientY };
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* 有些环境不支持 */ }
      this.onHumanInput?.('down');
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pointerId || !this.last) return;
      // 合并同一帧的多次 move（高刷屏 / coalesced events）
      this.pendingDelta.x += e.clientX - this.last.x;
      this.pendingDelta.y += e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      this.onHumanInput?.('move');
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.pointerId) return;
      this.pointerId = null;
      this.last = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  }

  /** 放下手指（接手 / 交还时调用） */
  releasePointer(): void {
    if (this.pointerId !== null && this.element) {
      try { this.element.releasePointerCapture(this.pointerId); } catch (_) { /* ignore */ }
    }
    this.pointerId = null;
    this.last = null;
    this.pendingDelta = { x: 0, y: 0 };
  }

  private setupKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (['a', 'd', 'w', 's', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
        if (!this.humanEnabled) return;
        this.keys.add(k);
        this.onHumanInput?.('key');
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** 新开一局：目标点放到飞机当前位置 */
  reset(x: number, y: number): void {
    this.target = { x, y };
    this.pendingDelta = { x: 0, y: 0 };
    this.aiTarget = null;
  }

  /** 安全区变了：把目标点也夹回玩法区 */
  clampTarget(): void {
    if (this.target) this.target = this.clamp(this.target.x, this.target.y);
  }

  private clamp(x: number, y: number): { x: number; y: number } {
    const pr = playRect();
    const m = 18;
    return {
      x: Math.max(pr.left + m, Math.min(pr.right - m, x)),
      y: Math.max(pr.top + 40, Math.min(pr.bottom - 46, y)),
    };
  }

  update(world: World, delta: number): void {
    if (LevelManager.isVictoryExit()) return;

    let player = undefined as any;
    for (const e of world.entities) {
      if (!e.active) continue;
      const tag = e.getComponent<Tag>('Tag');
      if (tag && tag.value === 'player') { player = e; break; }
    }
    if (!player) return;
    const velocity = player.getComponent('Velocity') as Velocity | undefined;
    const transform = player.getComponent('Transform') as Transform | undefined;
    if (!velocity || !transform) return;

    if (world.paused) {
      // 暂停（选升级）时丢掉拖动的累积量，免得恢复时飞机一下窜出去
      this.pendingDelta = { x: 0, y: 0 };
      velocity.vx = 0;
      velocity.vy = 0;
      return;
    }

    if (!this.target) this.target = { x: transform.x, y: transform.y };
    const stats = player.getComponent('PlayerStats') as PlayerStats | undefined;
    const speedMul = stats ? stats.moveSpeedMultiplier || 1 : 1;
    let maxSpeed = MAX_SPEED_TOUCH;

    if (this.source === 'ai') {
      if (this.aiTarget) this.target = this.clamp(this.aiTarget.x, this.aiTarget.y);
      maxSpeed = MAX_SPEED_AI * speedMul;
      this.pendingDelta = { x: 0, y: 0 };
    } else {
      // 触屏 / 鼠标：相对位移
      if (this.pendingDelta.x || this.pendingDelta.y) {
        const s = VIEW.scale || 1;
        this.target = this.clamp(
          this.target.x + (this.pendingDelta.x / s) * DRAG_GAIN,
          this.target.y + (this.pendingDelta.y / s) * DRAG_GAIN
        );
        this.pendingDelta = { x: 0, y: 0 };
      }
      // 键盘
      let kx = 0, ky = 0;
      if (this.keys.has('a') || this.keys.has('arrowleft')) kx -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) kx += 1;
      if (this.keys.has('w') || this.keys.has('arrowup')) ky -= 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) ky += 1;
      if (kx || ky) {
        const m = Math.hypot(kx, ky);
        const sp = KEY_SPEED * speedMul;
        this.target = this.clamp(transform.x + (kx / m) * sp * 0.12, transform.y + (ky / m) * sp * 0.12);
        maxSpeed = sp;
      }
    }

    // 追目标：指数逼近 + 速度上限
    let vx = (this.target.x - transform.x) * FOLLOW;
    let vy = (this.target.y - transform.y) * FOLLOW;
    const sp = Math.hypot(vx, vy);
    if (sp > maxSpeed) {
      vx = (vx / sp) * maxSpeed;
      vy = (vy / sp) * maxSpeed;
    }
    // 防止一帧冲过头
    const dt = Math.max(delta, 1e-4);
    const dx = this.target.x - transform.x, dy = this.target.y - transform.y;
    if (Math.abs(vx * dt) > Math.abs(dx)) vx = dx / dt;
    if (Math.abs(vy * dt) > Math.abs(dy)) vy = dy / dt;
    velocity.vx = vx;
    velocity.vy = vy;
  }

  /** 飞机要去的目标点（AI 画手指用） */
  getTarget(): { x: number; y: number } | null {
    return this.target;
  }
}

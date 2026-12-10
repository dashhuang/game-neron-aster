/**
 * Game Engine - 游戏引擎主循环
 * 整合 PixiJS 渲染器和 ECS 世界
 *
 * 信息流版（XD Games）的主流程：
 * - 打开就是一局「无尽航线」（levels.json 的 endless），死了结算、再来一局，不经过菜单。
 * - 画布铺满整个视口：世界尺寸按宽高比动态算（较窄的一边对齐设计尺寸），不再固定 720×1280 缩小居中留黑边。
 * - 界面（分数、血量、升级卡、结算）是 DOM（见 ui/Hud.ts），按外壳安全区排版。
 * - 信息流协议（ready / state 心跳 / AI 自玩 / 接手 / 安全区 / 存档桥）见 feed/Feed.ts。
 * 原来的主菜单、关卡选择、天赋树原型、弧线测试界面代码仍在 ui/ 目录里，没有接进这个流程。
 */

import { Application, BitmapFont, BitmapText, Container, Graphics } from 'pixi.js';
import { World, Events, Entity } from './ECS';
import { Weapon } from '../components/Weapon';
import {
  COLORS, EntityType, GAME_HEIGHT, GAME_WIDTH, LAYERS, VIEW, DESIGN_MIN_WIDTH, DESIGN_MIN_HEIGHT,
  setWorldSize, playRect,
} from '../config/constants';
import { createPlayer } from '../entities/Player';
import { createPlayerBulletFromWeapon } from '../entities/Projectile';
import { createEnemyBullet } from '../entities/EnemyBullet';
import { createExplosion, createHitSparks, createShockwave } from '../entities/ParticleEffect';
import { createTransform } from '../components/Transform';
import { createVelocity } from '../components/Velocity';
import { createRender } from '../components/Render';
import { createTag } from '../components/Tag';
import { createCollider } from '../components/Collider';
import { Transform } from '../components/Transform';
import { Health } from '../components/Health';
import { PlayerXP } from '../components/XP';
import { EnemyData } from '../components/EnemyData';
import { StatModifier, calculateStat } from '../components/StatModifier';
import { NeonRenderer } from '../graphics/NeonRenderer';
import { Starfield } from '../graphics/Starfield';

// 系统导入
import { InputSystem } from '../systems/InputSystem';
import { MovementSystem } from '../systems/MovementSystem';
import { WeaponSystem } from '../systems/WeaponSystem';
import { EnemyWeaponSystem } from '../systems/EnemyWeaponSystem';
import { HomingSystem } from '../systems/HomingSystem';
import { CollisionSystem } from '../systems/CollisionSystem';
import { HealthSystem } from '../systems/HealthSystem';
import { PickupSystem, xpForLevel } from '../systems/PickupSystem';
import { RenderSystem } from '../systems/RenderSystem';
import { LifetimeSystem } from '../systems/LifetimeSystem';
import { WaveSystem } from '../systems/WaveSystem';
import { BossSystem } from '../systems/BossSystem';
import { DeathSystem } from '../systems/DeathSystem';
import { CleanupSystem } from '../systems/CleanupSystem';
import { PerformanceSystem } from '../systems/PerformanceSystem';
import { HitFlashSystem } from '../systems/HitFlashSystem';
import { AISystem } from '../systems/AISystem';
import { ProjectileSystem } from '../systems/ProjectileSystem';
import { ParticleSystem } from '../systems/ParticleSystem';
import { UpgradeSystem, UpgradeOption } from '../systems/UpgradeSystem';
import { StatModifierSystem } from '../systems/StatModifierSystem';
import { CompanionSystem } from '../systems/CompanionSystem';
import { CompanionWeaponSystem } from '../systems/CompanionWeaponSystem';
import { CameraSystem } from '../systems/CameraSystem';
import { gameData } from '../data/DataLoader';
import { createCompanionBullet } from '../entities/CompanionBullet';
import { ENEMY_COLORS } from '../entities/Enemy';

import { IN_FEED, feed, feedHooks, send, Safe, FeedMode } from '../feed/Feed';
import { sfx } from '../feed/Sfx';
import { AutoPilot } from '../feed/AutoPilot';
import { Hud } from '../ui/Hud';

const SAVE_KEY = 'neonAster.feed.v1';
const LEVEL_ID = 'endless';
const POPUP_FONT = 'NeonPop';

type Phase = 'title' | 'play' | 'cards' | 'over';

interface Popup {
  text: BitmapText;
  life: number;
  max: number;
  vy: number;
}

const reduceMotion = (() => {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
})();

export class GameEngine {
  private app: Application;
  private world: World;
  private gameStage: Container;
  private popupLayer: Container;
  private starfield?: Starfield;
  private thruster?: Graphics;
  private inputSystem: InputSystem;
  private upgradeSystem?: UpgradeSystem;
  private waveSystem?: WaveSystem;
  private hud!: Hud;
  private pilot = new AutoPilot();
  private ghost = document.getElementById('ghost') as HTMLElement;
  private fpsEl: HTMLElement | null = null;

  private phase: Phase = 'play';
  private player?: Entity;
  private run = {
    score: 0,
    personalBase: 0,
    personalBank: 0,
    humanSeg: false,
    kills: 0,
    combo: 0,
    comboTimer: 0,
    maxCombo: 0,
    time: 0,
    pendingLevelUps: 0,
    humanPlayed: false,
    overAt: 0,
    wave: 1,
    bossWave: false,
    lastComboBanner: 0,
  };
  private save = { best: 0, runs: 0 };
  private runIndex = 0;
  private aiTimer = 0;
  private overTimer = 0;
  private cardPicked = false;
  private ready = false;
  private lastPush = 0;
  private lastSent = '';
  private lastActivity = 0;
  private popups: Popup[] = [];
  private nowMs = 0;
  private bank = 0;
  private fpsAcc = { t: 0, n: 0 };
  /** 画布分辨率：渲染跟不上（软件渲染、弱机）时自动降，保证心跳和操作不被卡住 */
  private res = Math.min(window.devicePixelRatio || 1, 2);
  private perf = { t: 0, n: 0 };

  constructor() {
    this.app = new Application();
    this.world = new World();
    this.gameStage = new Container();
    this.popupLayer = new Container();
    this.inputSystem = new InputSystem();
    this.loadSave();
  }

  // ===========================================================================
  // 存档（信息流里走存档桥；只在真人玩时写）
  // ===========================================================================

  private loadSave(): void {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}');
      this.save.best = Math.max(0, Number(d.best) || 0);
      this.save.runs = Math.max(0, Number(d.runs) || 0);
    } catch (_) { /* 没有存档 */ }
  }

  private writeSave(): void {
    if (feed.mode !== 'human') return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (_) { /* 存不了就算了 */ }
  }

  // ===========================================================================
  // 启动
  // ===========================================================================

  async init(): Promise<void> {
    await gameData.loadAll();

    await this.app.init({
      width: innerWidth,
      height: innerHeight,
      backgroundAlpha: 0,
      antialias: false,
      resolution: this.res,
      autoDensity: true,
      preference: 'webgl',
      powerPreference: 'high-performance',
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    });
    this.app.stage.eventMode = 'none';
    document.getElementById('app')!.appendChild(this.app.canvas);
    this.inputSystem.attach(this.app.canvas);
    this.inputSystem.onHumanInput = (kind) => this.onHumanInput(kind);

    BitmapFont.install({
      name: POPUP_FONT,
      style: {
        fontFamily: 'ui-rounded, "SF Pro Rounded", "PingFang SC", Arial, sans-serif',
        fontSize: 30,
        fontWeight: '800',
        fill: 0xffffff,
        stroke: { color: 0x000000, width: 4 },
      },
      chars: [['0', '9'], '+×.!'],
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });

    this.starfield = new Starfield(this.app.renderer as any);
    this.app.stage.addChild(this.starfield.container);
    this.gameStage.sortableChildren = true;
    this.app.stage.addChild(this.gameStage);

    this.hud = new Hud();
    if (reduceMotion) CameraSystem.strength = 0.3;
    if (/[?&]debug\b/.test(location.search)) {
      this.fpsEl = document.createElement('div');
      this.fpsEl.id = 'fps';
      (window as any).__neon = this;
      document.body.appendChild(this.fpsEl);
    }

    this.layout();
    addEventListener('resize', () => this.layout());
    addEventListener('orientationchange', () => setTimeout(() => this.layout(), 120));
    this.bindFeed();

    this.startRun();
    if (!IN_FEED) {
      // 单独打开：标题页，点一下开始（AI 不运行）
      this.phase = 'title';
      this.world.pause();
      this.hud.showTitle(this.save.best, () => {
        sfx.ensure();
        this.startRun();
      });
    }

    this.app.ticker.maxFPS = 0;
    this.app.ticker.add((ticker) => {
      this.adaptQuality(ticker.deltaMS);
      this.update(Math.min(ticker.deltaMS / 1000, 0.05));
    });
    if (IN_FEED && !feed.running) this.app.ticker.stop();
    document.addEventListener('visibilitychange', () => this.syncTicker());

    // 心跳：运行时至少每秒一次（外壳 3 秒收不到会当卡死重载）
    setInterval(() => { if (IN_FEED && feed.running && !document.hidden) this.pushState(false); }, 400);
    this.ready = true;
    send('ready', this.snapshot());
  }

  // ===========================================================================
  // 视口与安全区
  // ===========================================================================

  /** 世界尺寸跟着视口走：保证至少看到 600×1060，多出来的一边给视野 */
  private layout(): void {
    const cssW = Math.max(1, innerWidth);
    const cssH = Math.max(1, innerHeight);
    const scale = Math.min(cssW / DESIGN_MIN_WIDTH, cssH / DESIGN_MIN_HEIGHT);
    VIEW.scale = scale;
    VIEW.cssWidth = cssW;
    VIEW.cssHeight = cssH;
    setWorldSize(cssW / scale, cssH / scale);
    this.app.renderer.resize(cssW, cssH, this.res);
    this.app.stage.scale.set(scale);
    this.starfield?.resize(GAME_WIDTH, GAME_HEIGHT);
    this.applySafe(feed.safe);
  }

  /** 每 1.5 秒看一次平均帧时；持续慢于 ~22 fps 就把分辨率降一档（最低 0.5） */
  private adaptQuality(deltaMS: number): void {
    if (deltaMS > 1000) { this.perf.t = 0; this.perf.n = 0; return; }   // 刚从暂停 / 后台回来，不算
    this.perf.t += deltaMS;
    this.perf.n++;
    if (this.perf.t < 1500) return;
    const avg = this.perf.t / this.perf.n;
    this.perf.t = 0;
    this.perf.n = 0;
    if (avg <= 45 || this.res <= 0.5) return;
    this.res = this.res > 1 ? 1 : Math.max(0.5, Math.round(this.res * 0.7 * 100) / 100);
    this.layout();
  }

  private applySafe(s: Safe): void {
    const st = document.documentElement.style;
    st.setProperty('--st', `${s.top || 0}px`);
    st.setProperty('--sb', `${s.bottom || 0}px`);
    st.setProperty('--sr', `${s.right || 0}px`);
    const k = VIEW.scale || 1;
    VIEW.safeTop = (s.top || 0) / k + 74 / k;    // HUD 占的两行也让开
    VIEW.safeBottom = (s.bottom || 0) / k;
    VIEW.safeRight = (s.right || 0) / k;
    this.inputSystem.clampTarget();
    if (!this.app.ticker.started) this.app.render();
  }

  // ===========================================================================
  // 信息流
  // ===========================================================================

  private bindFeed(): void {
    // 卡片、结算页这些 DOM 层上的操作也算「真人还在玩」，不然选卡时外壳会以为人走了
    const touch = (e: Event) => {
      if (e.type === 'pointermove' && !(e as PointerEvent).buttons) return;
      this.onHumanInput(e.type === 'pointerdown' ? 'down' : 'move');
    };
    addEventListener('pointerdown', touch, { capture: true, passive: true });
    addEventListener('pointermove', touch, { capture: true, passive: true });
    addEventListener('keydown', touch, { capture: true, passive: true });

    feedHooks.init = () => {
      this.applySafe(feed.safe);
      this.applyMode(feed.mode);
      sfx.muted = feed.muted;
      if (this.ready) send('ready', this.snapshot());
    };
    feedHooks.run = (on) => {
      if (on) sfx.ensure(); else sfx.pause();
      this.syncTicker();
      if (!on) {
        // 停下时 AI 的选卡 / 重开也一起停，恢复后按当前阶段重新安排
        clearTimeout(this.aiTimer);
        this.ghost.classList.remove('press');
        this.hideGhost();
      } else if (feed.mode === 'ai') {
        this.resumeAI();
      }
    };
    feedHooks.mode = (mode, prev) => {
      if (prev === 'human' && mode === 'ai') {
        this.save.best = Math.max(this.save.best, this.personalScore());
        feed.mode = 'human';
        this.writeSave();       // 交还给 AI 那一刻先存一次真人进度
        feed.mode = 'ai';
      }
      this.applyMode(mode);
      this.pushState(true);
    };
    feedHooks.safe = (s) => this.applySafe(s);
    feedHooks.mute = (m) => { sfx.muted = m; if (!m) sfx.ensure(); };
    feedHooks.unlock = () => sfx.ensure();
    feedHooks.tap = (x, y) => {
      if (feed.mode !== 'human') return;
      // 按收到时的布局换算（外壳先发 tap 再发新的 safe）
      const cx = x * innerWidth, cy = y * innerHeight;
      const el = document.elementFromPoint(cx, cy) as HTMLElement | null;
      const btn = el?.closest('.card, #again') as HTMLElement | null;
      if (btn) setTimeout(() => btn.click(), 0);
    };
  }

  private syncTicker(): void {
    const shouldRun = (!IN_FEED || feed.running) && !document.hidden;
    if (shouldRun && !this.app.ticker.started) this.app.ticker.start();
    if (!shouldRun && this.app.ticker.started) this.app.ticker.stop();
  }

  private applyMode(mode: FeedMode): void {
    clearTimeout(this.aiTimer);
    this.inputSystem.releasePointer();
    if (mode === 'human') {
      this.inputSystem.source = 'human';
      this.inputSystem.humanEnabled = true;
      this.hideGhost();
      this.run.humanPlayed = true;
      if (!this.run.humanSeg) {
        this.run.humanSeg = true;
        this.run.personalBase = this.run.score;   // 每次接手重记起点：AI 拿的分不算个人成绩
      }
    } else {
      if (this.run.humanSeg) {
        // 交还时把这一段真人所得存进来，之后 AI 打的分不会混进个人成绩
        this.run.personalBank += Math.max(0, this.run.score - this.run.personalBase);
        this.run.humanSeg = false;
      }
      this.inputSystem.source = 'ai';
      this.inputSystem.humanEnabled = false;
      this.pilot.reset();
      this.resumeAI();
    }
  }

  /** AI 只在 mode 为 ai 且外壳让跑时操作（单独打开时没有 AI） */
  private aiMayAct(): boolean {
    return IN_FEED && feed.mode === 'ai' && feed.running;
  }

  private resumeAI(): void {
    if (!this.aiMayAct()) return;
    if (this.phase === 'cards') this.scheduleAICardPick();
    if (this.phase === 'over' && this.hud.isOverShown()) this.scheduleAIRestart(1800);
  }

  private onHumanInput(_kind: string): void {
    if (feed.mode !== 'human') return;
    const now = performance.now();
    if (IN_FEED && now - this.lastActivity > 500) {
      this.lastActivity = now;
      send('activity');
    }
    if (_kind === 'down') sfx.ensure();
  }

  private personalScore(): number {
    if (!this.run.humanPlayed) return 0;
    return this.run.personalBank + (this.run.humanSeg ? Math.max(0, this.run.score - this.run.personalBase) : 0);
  }

  private snapshot(): Record<string, unknown> {
    const wave = this.run.wave;
    let label = `第 ${wave} 波 · Lv.${this.playerLevel()}`;
    if (this.run.bossWave) label = `第 ${wave} 波 · 首领战`;
    if (this.phase === 'over') label = `坠毁 · 第 ${wave} 波`;
    if (this.phase === 'cards') label = `第 ${wave} 波 · 选升级`;
    return {
      score: this.run.score,
      best: this.save.best,
      round: wave,
      label,
      over: false,
      audio: sfx.state(),
      personalScore: this.personalScore(),
    };
  }

  private pushState(force: boolean): void {
    if (!IN_FEED) return;
    const s = this.snapshot();
    const key = JSON.stringify(s);
    const now = performance.now();
    if (force || key !== this.lastSent || now - this.lastPush > 550) {
      this.lastSent = key;
      this.lastPush = now;
      send('state', s);
    }
  }

  // ===========================================================================
  // 一局
  // ===========================================================================

  private startRun(): void {
    clearTimeout(this.aiTimer);
    clearTimeout(this.overTimer);
    this.hud.hideOver();
    this.hud.hideCards();

    // 清场
    this.gameStage.removeChildren();
    this.world.reset();
    ENEMY_COLORS.clear();
    this.popups.forEach(p => p.text.destroy());
    this.popups = [];

    this.registerSystems();

    const playerConfig = gameData.getPlayer('fighter_alpha');
    const pr = playRect();
    const px = (pr.left + pr.right) / 2;
    const py = pr.bottom - Math.min(220, (pr.bottom - pr.top) * 0.22);
    if (playerConfig) {
      this.player = createPlayer(this.world, this.gameStage, px, py, playerConfig);
      const xp = this.player.getComponent<PlayerXP>('PlayerXP');
      if (xp) xp.nextLevelXP = xpForLevel(1, playerConfig.levelUpXPBase ?? 10, playerConfig.levelUpXPScale ?? 1.5);
      const hp = this.player.getComponent<Health>('Health');
      if (hp) hp.invuln = 1.0;
    }
    this.thruster = NeonRenderer.createThruster(playerConfig?.size ?? 26);
    this.thruster.zIndex = LAYERS.PLAYER - 0.5;
    this.thruster.blendMode = 'add';
    this.gameStage.addChild(this.thruster);
    this.popupLayer.zIndex = LAYERS.UI;
    this.gameStage.addChild(this.popupLayer);

    this.inputSystem.reset(px, py);
    this.pilot.reset();
    this.setupEventListeners();
    this.waveSystem!.loadLevel(LEVEL_ID, this.world);

    const humanNow = feed.mode === 'human';
    this.run = {
      score: 0, personalBase: 0, personalBank: 0, humanSeg: humanNow, kills: 0, combo: 0, comboTimer: 0, maxCombo: 0, time: 0,
      pendingLevelUps: 0, humanPlayed: humanNow, overAt: 0, wave: 1, bossWave: false, lastComboBanner: 0,
    };
    this.runIndex++;
    this.phase = 'play';
    this.world.resume();
    if (this.starfield) this.starfield.speedMul = 1;
    this.hud.setScore(0, true);
    this.hud.setCombo(0, 1);
    this.hud.setBoss(null, 0);
    this.hud.setBest(this.save.best);
    this.applyMode(feed.mode);
    this.pushState(true);
  }

  private registerSystems(): void {
    this.upgradeSystem = new UpgradeSystem(this.gameStage);
    this.waveSystem = new WaveSystem(this.gameStage);

    this.world
      .addSystem(this.inputSystem)
      .addSystem(new StatModifierSystem())
      .addSystem(new AISystem())
      .addSystem(new ProjectileSystem())
      .addSystem(new HomingSystem())
      .addSystem(new MovementSystem())
      .addSystem(new CompanionSystem())
      .addSystem(new CompanionWeaponSystem())
      .addSystem(new WeaponSystem())
      .addSystem(new EnemyWeaponSystem())
      .addSystem(new CollisionSystem())
      .addSystem(new HealthSystem())
      .addSystem(new PickupSystem())
      .addSystem(new ParticleSystem())
      .addSystem(new LifetimeSystem())
      .addSystem(new CleanupSystem(this.gameStage))
      .addSystem(new PerformanceSystem())
      .addSystem(this.waveSystem)
      .addSystem(new BossSystem())
      .addSystem(new DeathSystem(this.gameStage))
      .addSystem(new HitFlashSystem())
      .addSystem(new CameraSystem(this.world, this.gameStage))
      .addSystem(this.upgradeSystem)
      .addSystem(new RenderSystem());

    // HealthSystem / DeathSystem 在第一次 update 时才注册监听，先空跑一帧把监听挂上
    const paused = this.world.paused;
    this.world.paused = true;
    for (const s of this.world.systems) {
      if (s instanceof HealthSystem || s instanceof DeathSystem) s.update(this.world, 0);
    }
    this.world.paused = paused;
  }

  private setupEventListeners(): void {
    const bus = this.world.eventBus;

    // 玩家 / 僚机射击
    bus.on(Events.SHOOT, (data) => {
      if (data.companion) {
        const directionX = data.directionX ?? Math.cos((data.rotation ?? 0) - Math.PI / 2);
        const directionY = data.directionY ?? Math.sin((data.rotation ?? 0) - Math.PI / 2);
        createCompanionBullet(this.world, this.gameStage, {
          ownerId: data.ownerId, x: data.x, y: data.y, directionX, directionY,
          damage: data.damage, bulletSpeed: data.bulletSpeed, bulletSize: data.bulletSize,
          tag: data.tag ?? EntityType.COMPANION_BULLET,
        });
        return;
      }
      const player = this.player;
      if (!player || !player.active || player.id !== data.ownerId) return;
      const weapon = player.getComponent<Weapon>('Weapon');
      const baseConfig = weapon ? gameData.getWeapon(data.weaponId) : undefined;
      if (!weapon || !baseConfig) return;
      const bulletConfig = {
        ...baseConfig,
        damage: weapon.damage, bulletSpeed: weapon.bulletSpeed, bulletSize: weapon.bulletSize,
        bulletLifetime: 1.6, pierce: weapon.pierce, chain: weapon.chain,
      } as any;
      // 散射升级：扇形多发，两侧的伤害打七折
      const mods = player.getComponent<StatModifier>('StatModifier');
      const spread = Math.max(1, Math.round(mods ? calculateStat('spread', 1, mods.modifiers) : 1));
      const y = data.y - 18;
      if (spread <= 1) {
        createPlayerBulletFromWeapon(this.world, this.gameStage, data.x, y, bulletConfig, 0, -1, EntityType.PLAYER_BULLET);
      } else {
        const fan = 0.13;
        for (let i = 0; i < spread; i++) {
          const a = (i - (spread - 1) / 2) * fan;
          const side = a !== 0;
          const cfg = side ? { ...bulletConfig, damage: bulletConfig.damage * 0.7 } : bulletConfig;
          const b = createPlayerBulletFromWeapon(this.world, this.gameStage, data.x, y, cfg, Math.sin(a), -Math.cos(a), EntityType.PLAYER_BULLET);
          const t = b.getComponent<Transform>('Transform');
          if (t) t.rotation = a;
        }
      }
      sfx.shoot();
    });

    // 敌人射击（带波次倍率）
    bus.on(Events.ENEMY_SHOOT, (data) => {
      const base = gameData.getWeapon(data.weaponId);
      if (!base) return;
      const owner = this.world.entities.find(e => e.id === data.ownerId);
      const mul = owner?.getComponent<EnemyData>('EnemyData')?.mul;
      const weaponConfig = mul
        ? { ...base, damage: base.damage * mul.damage, bulletSpeed: base.bulletSpeed * mul.bulletSpeed }
        : base;
      let vx = 0, vy = weaponConfig.bulletSpeed;
      if (weaponConfig.fireDirection === 'player' && this.player && this.player.active) {
        const pt = this.player.getComponent<Transform>('Transform');
        if (pt) {
          const dx = pt.x - data.x, dy = pt.y - data.y;
          const d = Math.hypot(dx, dy) || 1;
          vx = (dx / d) * weaponConfig.bulletSpeed;
          vy = (dy / d) * weaponConfig.bulletSpeed;
        }
      } else if (weaponConfig.fireDirection === 'forward') {
        const a = data.rotation ?? 0;
        vx = Math.cos(a) * weaponConfig.bulletSpeed;
        vy = Math.sin(a) * weaponConfig.bulletSpeed;
      } else if (weaponConfig.fireDirection === 'random') {
        const a = Math.random() * Math.PI * 2;
        vx = Math.cos(a) * weaponConfig.bulletSpeed;
        vy = Math.sin(a) * weaponConfig.bulletSpeed;
      }
      const count = weaponConfig.spreadCount ?? 1;
      const spreadAngle = ((weaponConfig.spreadAngle ?? 30) * Math.PI) / 180;
      const baseAngle = Math.atan2(vy, vx);
      for (let i = 0; i < count; i++) {
        const a = count > 1 ? baseAngle - spreadAngle / 2 + (spreadAngle / (count - 1)) * i : baseAngle;
        const sx = data.x + Math.cos(a) * 25, sy = data.y + Math.sin(a) * 25;
        createEnemyBullet(this.world, this.gameStage, sx, sy,
          Math.cos(a) * weaponConfig.bulletSpeed, Math.sin(a) * weaponConfig.bulletSpeed, weaponConfig);
      }
    });

    bus.on(Events.LEVEL_UP, () => {
      this.run.pendingLevelUps++;
      if (this.phase === 'play') this.openCards();
    });

    bus.on(Events.DEATH, (data) => {
      const entity = data?.entity as Entity | undefined;
      if (!entity) return;
      const tag = entity.getComponent<any>('Tag');
      const t = entity.getComponent<Transform>('Transform');
      if (tag?.value === EntityType.PLAYER) {
        if (t) {
          createShockwave(this.world, this.gameStage, t.x, t.y, COLORS.PLAYER, 220, 0.6);
          createExplosion(this.world, this.gameStage, t.x, t.y, 0xffffff, 'explosion_large', 30);
        }
        this.gameOver();
        return;
      }
      if (tag?.value !== EntityType.ENEMY || !t) return;
      const ed = entity.getComponent<EnemyData>('EnemyData');
      const cfg = ed ? gameData.getEnemy(ed.configId) : undefined;
      this.onEnemyKilled(t.x, t.y, cfg?.score ?? (cfg?.xpDrop ?? 1) * 10, !!cfg?.elite, cfg?.color ?? 0xffffff);
    });

    bus.on(Events.PICKUP, (data) => {
      if (data.type === 'xp') sfx.pickup(this.run.combo);
      if (data.type === 'heal') {
        sfx.heal();
        if (data.amount > 0) this.popup(data.x, data.y - 20, `+${data.amount}`, COLORS.HEAL, 1.1);
      }
    });

    bus.on('player_hurt', () => {
      this.hud.hurt();
      sfx.hurt();
      this.run.combo = 0;
      if (feed.mode === 'human') { try { navigator.vibrate?.(35); } catch (_) { /* ignore */ } }
    });

    bus.on('bullet_hit', (d) => {
      createHitSparks(this.world, this.gameStage, d.x, d.y, 0xbfefff, 2);
      sfx.hit();
    });

    bus.on('wave_start', (d) => {
      this.run.wave = d.wave;
      this.run.bossWave = !!d.boss;
      this.hud.setWave(d.wave, !!d.boss);
      if (d.boss) {
        this.hud.showBanner('警告', '首领来袭', 'boss', 2.2);
        sfx.warn();
      } else {
        this.hud.showBanner(`第 ${d.wave} 波`, d.wave === 1 ? '拖动战机 · 自动射击' : '', '', d.wave === 1 ? 2.0 : 1.3);
        if (d.wave > 1) sfx.wave();
      }
      this.pushState(true);
    });

    bus.on('boss_spawn', (d) => {
      this.hud.setBoss(d.name, 1);
      bus.emit('shake', { amount: 8 });
    });
  }

  private onEnemyKilled(x: number, y: number, pts: number, elite: boolean, color: number): void {
    const r = this.run;
    r.kills++;
    r.combo++;
    r.comboTimer = 1.6;
    r.maxCombo = Math.max(r.maxCombo, r.combo);
    const mul = 1 + Math.min(20, Math.floor(r.combo / 5)) * 0.1;
    const gained = Math.round(pts * mul);
    r.score += gained;
    this.hud.setScore(r.score);
    this.popup(x, y, `+${gained}`, elite ? COLORS.NEON_GOLD : (mul > 1 ? 0xfff2a8 : 0xffffff), elite ? 1.8 : (mul >= 2 ? 1.15 : 0.9));
    createShockwave(this.world, this.gameStage, x, y, color, elite ? 260 : 46, elite ? 0.7 : 0.28);
    sfx.explode(elite);
    if (elite) {
      this.world.eventBus.emit('shake', { amount: 20 });
      this.hud.flash('lvl');
      this.hud.showBanner('首领击破', `+${gained}`, 'lv', 1.8);
      this.hud.setBoss(null, 0);
      this.dropHeal(x, y, 40);
    } else if (Math.random() < 0.025) {
      this.dropHeal(x, y, 20);
    }
    if (r.combo >= 10 && r.combo % 10 === 0 && r.combo !== r.lastComboBanner) {
      r.lastComboBanner = r.combo;
      this.hud.showBanner(`${r.combo} 连击`, `得分 ×${mul.toFixed(1)}`, 'combo', 1.0);
      sfx.combo(r.combo / 10);
    }
    if (feed.mode === 'human' && elite) { try { navigator.vibrate?.([30, 40, 60]); } catch (_) { /* ignore */ } }
  }

  private dropHeal(x: number, y: number, amount: number): void {
    const e = this.world.createEntity();
    const sprite = NeonRenderer.createHealOrb(11);
    this.gameStage.addChild(sprite);
    e.addComponent(createTransform(x, y, 0, 1));
    e.addComponent(createVelocity((Math.random() - 0.5) * 40, 70));
    e.addComponent(createCollider(14, 'pickup'));
    e.addComponent(createRender(sprite, LAYERS.PICKUPS));
    e.addComponent(createTag(EntityType.PICKUP));
    e.addComponent({ type: 'HealOrb', amount } as any);
  }

  private popup(x: number, y: number, text: string, color: number, size: number): void {
    if (this.popups.length > 26) {
      const old = this.popups.shift();
      old?.text.destroy();
    }
    const t = new BitmapText({ text, style: { fontFamily: POPUP_FONT, fontSize: 22 * size } });
    t.anchor.set(0.5);
    t.tint = color;
    t.x = x;
    t.y = y;
    this.popupLayer.addChild(t);
    this.popups.push({ text: t, life: 0, max: 0.75, vy: -70 });
  }

  // ---------------------------------------------------------------------------
  // 升级卡
  // ---------------------------------------------------------------------------

  private cardOptions: UpgradeOption[] = [];

  private openCards(): void {
    if (!this.upgradeSystem || this.phase !== 'play' || !this.player?.active) return;
    const options = this.upgradeSystem.getRandomUpgrades(this.world, 3);
    const lv = this.playerLevel();
    sfx.levelUp();
    this.hud.flash('lvl');
    if (!options.length) {
      // 全满级：直接修一点血
      this.run.pendingLevelUps = 0;
      const hp = this.player.getComponent<Health>('Health');
      if (hp) hp.current = Math.min(hp.max, hp.current + hp.max * 0.3);
      return;
    }
    this.cardOptions = options;
    this.cardPicked = false;
    this.phase = 'cards';
    this.world.pause();
    if (this.starfield) this.starfield.speedMul = 0.25;
    this.inputSystem.releasePointer();
    this.hud.showCards(options, lv, (i) => this.pickCard(i));
    this.pushState(true);
    if (this.aiMayAct()) this.scheduleAICardPick();
  }

  private pickCard(i: number): void {
    if (this.phase !== 'cards' || this.cardPicked || !this.upgradeSystem) return;
    const option = this.cardOptions[i];
    if (!option) return;
    this.cardPicked = true;   // 选了一张就锁住整排，收卡动画期间再点别的卡不生效
    this.hud.lockCards();
    clearTimeout(this.aiTimer);
    this.upgradeSystem.applyUpgradeOption(this.world, option);
    const extra = option.extra as { heal?: number } | undefined;
    const hp = this.player?.getComponent<Health>('Health');
    if (extra?.heal && hp) hp.current = Math.min(hp.max, hp.current + hp.max * extra.heal);
    sfx.pick();
    if (feed.mode === 'human') { try { navigator.vibrate?.(15); } catch (_) { /* ignore */ } }
    this.run.pendingLevelUps = Math.max(0, this.run.pendingLevelUps - 1);
    setTimeout(() => {
      if (this.phase !== 'cards') return;
      this.hud.hideCards();
      this.phase = 'play';
      if (this.run.pendingLevelUps > 0) {
        this.openCards();
        return;
      }
      this.world.resume();
      if (this.starfield) this.starfield.speedMul = 1;
      if (hp) hp.invuln = Math.max(hp.invuln ?? 0, 0.4);
      this.hud.showBanner(option.displayName.replace(/ (New|Max|Lv\. \d+)$/, ''), option.description.replace(/（Max）/, ''), 'lv', 1.0);
      this.pushState(true);
    }, 260);
  }

  private scheduleAICardPick(): void {
    clearTimeout(this.aiTimer);
    const hp = this.player?.getComponent<Health>('Health');
    const idx = this.pilot.chooseUpgrade(this.cardOptions, hp ? hp.current / hp.max : 1, feed.skill);
    // 先看一眼（0.7–1.2 秒），手指移到卡上，按下，松开
    this.aiTimer = window.setTimeout(() => {
      if (!this.aiMayAct() || this.phase !== 'cards') return;
      const el = this.hud.cardElements()[idx];
      if (!el) return;
      const r = el.getBoundingClientRect();
      this.moveGhost(r.left + r.width * 0.42, r.top + r.height * 0.55, true, true);
      this.aiTimer = window.setTimeout(() => {
        if (!this.aiMayAct() || this.phase !== 'cards') return;
        this.ghost.classList.add('press');
        this.aiTimer = window.setTimeout(() => {
          this.ghost.classList.remove('press');
          if (this.aiMayAct() && this.phase === 'cards') el.click();
        }, 160);
      }, 380);
    }, 700 + Math.random() * 500);
  }

  // ---------------------------------------------------------------------------
  // 结算
  // ---------------------------------------------------------------------------

  private gameOver(): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.waveSystem?.stopLevel();
    this.hud.hideCards();
    this.hud.setBoss(null, 0);
    this.inputSystem.releasePointer();
    if (this.starfield) this.starfield.speedMul = 0.3;
    sfx.over();
    const personal = this.personalScore();
    const human = feed.mode === 'human' || !IN_FEED;
    const newBest = human && personal > this.save.best;
    if (human) {
      this.save.best = Math.max(this.save.best, personal);
      this.save.runs++;
      this.writeSave();
      send('round', { score: personal, visit: feed.visit });
      try { navigator.vibrate?.([60, 50, 120]); } catch (_) { /* ignore */ }
    }
    const stats = {
      score: human ? personal : this.run.score,
      best: this.save.best,
      newBest,
      kills: this.run.kills,
      wave: this.run.wave,
      level: this.playerLevel(),
      time: this.run.time,
      maxCombo: this.run.maxCombo,
      ai: !human,
    };
    this.pushState(true);
    this.overTimer = window.setTimeout(() => {
      if (this.phase !== 'over') return;
      this.hud.showOver(stats, () => this.restartFromOver());
      this.hud.setBest(this.save.best);
      if (this.aiMayAct()) this.scheduleAIRestart(2400);
    }, 900);
  }

  private restartFromOver(): void {
    if (this.phase !== 'over') return;
    sfx.ensure();
    this.startRun();
  }

  private scheduleAIRestart(delay: number): void {
    clearTimeout(this.aiTimer);
    this.aiTimer = window.setTimeout(() => {
      if (!this.aiMayAct() || this.phase !== 'over') return;
      const btn = document.getElementById('again');
      if (!btn || btn.offsetParent === null) { this.startRun(); return; }
      const r = btn.getBoundingClientRect();
      this.moveGhost(r.left + r.width / 2, r.top + r.height / 2, true, true);
      this.aiTimer = window.setTimeout(() => {
        if (!this.aiMayAct() || this.phase !== 'over') return;
        btn.classList.add('press');
        this.ghost.classList.add('press');
        this.aiTimer = window.setTimeout(() => {
          btn.classList.remove('press');
          this.ghost.classList.remove('press');
          if (this.aiMayAct() && this.phase === 'over') this.startRun();
        }, 180);
      }, 420);
    }, delay);
  }

  // ===========================================================================
  // 每帧
  // ===========================================================================

  private playerLevel(): number {
    return this.player?.getComponent<PlayerXP>('PlayerXP')?.level ?? 1;
  }

  private update(delta: number): void {
    this.nowMs = performance.now();
    const aiDriving = IN_FEED && feed.mode === 'ai' && feed.running;

    if (this.phase === 'play' && !this.world.paused) {
      this.run.time += delta;
      if (aiDriving) {
        this.inputSystem.aiTarget = this.pilot.update(this.world, this.nowMs, delta, feed.skill);
      }
      if (this.run.comboTimer > 0) {
        this.run.comboTimer -= delta;
        if (this.run.comboTimer <= 0) this.run.combo = 0;
      }
    }

    if (this.phase !== 'title') this.world.update(delta);
    this.starfield?.update(delta);
    this.updatePlayerFx(delta);
    this.updatePopups(delta);
    this.updateHud(delta);
    this.updateGhost(aiDriving);

    if (this.fpsEl) {
      this.fpsAcc.t += delta;
      this.fpsAcc.n++;
      if (this.fpsAcc.t >= 0.5) {
        this.fpsEl.textContent = `${Math.round(this.fpsAcc.n / this.fpsAcc.t)} fps · ${this.world.entities.length} ent`;
        this.fpsAcc = { t: 0, n: 0 };
      }
    }
  }

  private updatePlayerFx(delta: number): void {
    const p = this.player;
    const th = this.thruster;
    if (!p || !p.active || !th) {
      if (th) th.visible = false;
      return;
    }
    const t = p.getComponent<Transform>('Transform');
    const v = p.getComponent<any>('Velocity');
    const r = p.getComponent<any>('Render');
    if (!t) return;
    // 机身随横向速度倾斜（只改显示，不影响子弹方向）
    const targetBank = Math.max(-0.32, Math.min(0.32, (v?.vx ?? 0) / 1800));
    this.bank += (targetBank - this.bank) * Math.min(1, delta * 12);
    if (r?.sprite) r.sprite.rotation = this.bank;
    th.visible = true;
    th.x = t.x;
    th.y = t.y;
    th.rotation = this.bank;
    const flicker = 0.85 + Math.random() * 0.3 + Math.max(0, -(v?.vy ?? 0)) / 2500;
    th.scale.set(1, flicker);
    th.alpha = r?.sprite?.alpha ?? 1;
  }

  private updatePopups(delta: number): void {
    if (!this.popups.length) return;
    const keep: Popup[] = [];
    for (const p of this.popups) {
      p.life += delta;
      const k = p.life / p.max;
      if (k >= 1) {
        p.text.destroy();
        continue;
      }
      p.text.y += p.vy * delta;
      p.vy *= 0.9;
      const pop = k < 0.15 ? 0.7 + (k / 0.15) * 0.45 : 1.15 - Math.min(0.15, (k - 0.15) * 0.5);
      p.text.scale.set(pop);
      p.text.alpha = k > 0.6 ? 1 - (k - 0.6) / 0.4 : 1;
      keep.push(p);
    }
    this.popups = keep;
  }

  private updateHud(delta: number): void {
    const p = this.player;
    if (p && p.active) {
      const hp = p.getComponent<Health>('Health');
      const xp = p.getComponent<PlayerXP>('PlayerXP');
      if (hp) this.hud.setHP(hp.current, hp.max);
      if (xp) this.hud.setXP(xp.current, xp.nextLevelXP, xp.level);
    } else {
      this.hud.setHP(0, 100);
    }
    const r = this.run;
    const mul = 1 + Math.min(20, Math.floor(r.combo / 5)) * 0.1;
    this.hud.setCombo(r.combo, mul);
    const boss = this.waveSystem?.getBoss();
    if (boss) {
      const bh = boss.getComponent<Health>('Health');
      const bd = boss.getComponent<EnemyData>('EnemyData');
      const name = bd ? gameData.getEnemy(bd.configId)?.name ?? '首领' : '首领';
      if (bh) this.hud.setBoss(name, bh.current / bh.max);
    }
    if (feed.mode === 'human' && this.personalScore() > this.save.best) {
      this.hud.setBest(this.personalScore(), '新纪录');
    }
    this.hud.tick(delta);
  }

  // ---------------------------------------------------------------------------
  // AI 的白色手指圆点
  // ---------------------------------------------------------------------------

  private ghostPos = { x: -100, y: -100 };
  private ghostOverride = 0;

  private moveGhost(x: number, y: number, on: boolean, hold = false): void {
    this.ghostPos = { x, y };
    this.ghost.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    this.ghost.classList.toggle('on', on);
    if (hold) this.ghostOverride = this.nowMs + 900;
  }

  private hideGhost(): void {
    this.ghost.classList.remove('on', 'press');
  }

  private updateGhost(aiDriving: boolean): void {
    if (!aiDriving) {
      if (this.ghost.classList.contains('on')) this.hideGhost();
      return;
    }
    if (this.phase !== 'play' || this.nowMs < this.ghostOverride) return;
    const p = this.player;
    const t = p?.active ? p.getComponent<Transform>('Transform') : undefined;
    if (!t) { this.hideGhost(); return; }
    // 相对拖动：手指在飞机下方一点的位置跟着动
    const k = VIEW.scale;
    const tx = t.x * k;
    const ty = Math.min(innerHeight - 18, t.y * k + 62);
    const nx = this.ghostPos.x < 0 ? tx : this.ghostPos.x + (tx - this.ghostPos.x) * 0.5;
    const ny = this.ghostPos.y < 0 ? ty : this.ghostPos.y + (ty - this.ghostPos.y) * 0.5;
    this.moveGhost(nx, ny, true);
    this.ghost.classList.toggle('press', this.pilot.pressing);
  }

  getApp(): Application {
    return this.app;
  }
}

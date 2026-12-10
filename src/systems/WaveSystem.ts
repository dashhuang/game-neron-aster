/**
 * WaveSystem - 波次管理系统
 * 处理关卡的敌人生成（脚本化波次、算法生成、无尽波次）
 *
 * 改动（信息流移植）：
 * - 新增 endless_waves：第 1 波脚本开场，之后按敌人池随机编队，逐波加难度，每 N 波一个首领。
 * - 延迟生成不再用 setTimeout（暂停 / 切走 / 重开时会把敌人刷进下一局），改成跟着游戏时间走的队列。
 * - 波次里的 weaponMultipliers / enemyMultipliers / initialFireDelay 以前只写在配置里、没生效，现在生效。
 */

import { System, World, Entity } from '../core/ECS';
import { Container } from 'pixi.js';
import { LevelConfig, WaveConfig, EnemyPoolEntry, EndlessConfig, EndlessPoolEntry } from '../data/types/LevelConfig';
import { EnemyConfig } from '../data/types/EnemyConfig';
import { gameData } from '../data/DataLoader';
import { createEnemyFromConfig } from '../entities/Enemy';
import { FormationFactory } from '../formations/FormationFactory';
import { GAME_HEIGHT, EntityType, playRect } from '../config/constants';
import { LevelManager } from '../managers/LevelManager';
import { Tag } from '../components/Tag';
import { EnemyData } from '../components/EnemyData';
import { Weapon } from '../components/Weapon';
import { resolveEnemyConfig } from '../utils/ConfigUtils';

export interface SpawnMods {
  hp: number;
  speed: number;
  damage: number;
  bulletSpeed: number;
  fireRate: number;
  initialFireDelay?: number;
}

const NO_MODS: SpawnMods = { hp: 1, speed: 1, damage: 1, bulletSpeed: 1, fireRate: 1 };

interface PendingSpawn {
  at: number;
  run: () => void;
}

export class WaveSystem extends System {
  private stage: Container;
  private currentLevel?: LevelConfig;
  private levelTime: number = 0;
  private waveIndex: number = 0;
  private algorithmSpawnTimer: number = 0;
  private difficultyMultiplier: number = 1.0;
  private isLevelActive: boolean = false;
  private pending: PendingSpawn[] = [];
  private entering: Array<{ entity: Entity; speed: number }> = [];

  // 无尽波次状态
  private wave: number = 1;
  private waveTime: number = 0;
  private groupTimer: number = 0;
  private openingIndex: number = 0;
  private boss?: Entity;
  private bossCount: number = 0;
  private bossClearedAt: number = -1;

  constructor(stage: Container) {
    super();
    this.stage = stage;
  }

  /**
   * 加载并启动关卡
   */
  loadLevel(levelId: string, world?: World): void {
    const level = gameData.getLevel(levelId);
    if (!level) {
      console.error(`未找到关卡配置: ${levelId}`);
      return;
    }

    this.currentLevel = level;
    this.levelTime = 0;
    this.waveIndex = 0;
    this.algorithmSpawnTimer = 0;
    this.difficultyMultiplier = 1.0;
    this.isLevelActive = true;
    this.pending = [];
    this.entering = [];
    this.wave = 1;
    this.waveTime = 0;
    this.groupTimer = 0.4;
    this.openingIndex = 0;
    this.boss = undefined;
    this.bossCount = 0;
    this.bossClearedAt = -1;

    LevelManager.startLevel(level);
    if (world && level.spawnMode === 'endless_waves') {
      world.eventBus.emit('wave_start', { wave: 1, boss: false });
    }
  }

  /**
   * 停止当前关卡（不再刷怪）
   */
  stopLevel(): void {
    this.isLevelActive = false;
    this.pending = [];
  }

  update(world: World, delta: number): void {
    if (!this.isLevelActive || !this.currentLevel) return;

    this.levelTime += delta;
    LevelManager.updateTime(delta);

    if (this.entering.length) this.updateEntering();

    // 跟着游戏时间走的延迟生成
    if (this.pending.length) {
      const due = this.pending.filter(p => p.at <= this.levelTime);
      if (due.length) {
        this.pending = this.pending.filter(p => p.at > this.levelTime);
        due.forEach(p => p.run());
      }
    }

    if (this.currentLevel.spawnMode === 'endless_waves') {
      this.processEndless(world, delta);
      return;
    }

    // 检查关卡完成条件
    if (this.currentLevel.duration && this.levelTime >= this.currentLevel.duration) {
      this.completeLevel(world);
      return;
    }

    if (this.currentLevel.spawnMode === 'wave_script') {
      this.processScriptedWaves(world);
      this.checkWaveScriptCompletion(world);
    } else if (this.currentLevel.spawnMode === 'algorithm') {
      this.processAlgorithmicSpawn(world, delta);
    }
  }

  // ---------------------------------------------------------------------------
  // 无尽波次
  // ---------------------------------------------------------------------------

  private endlessCfg(): EndlessConfig | undefined {
    return this.currentLevel?.endless;
  }

  /** 当前波次的敌人倍率 */
  private waveMods(): SpawnMods {
    const cfg = this.endlessCfg();
    if (!cfg) return NO_MODS;
    const n = this.wave - 1;
    const cap = cfg.scalingCap || {};
    return {
      hp: 1 + cfg.scaling.hp * n,
      speed: (cfg.speedBase ?? 1) * Math.min(cap.speed ?? 9, 1 + cfg.scaling.speed * n),
      damage: Math.min(cap.damage ?? 9, 1 + cfg.scaling.damage * n),
      bulletSpeed: Math.min(cap.bulletSpeed ?? 9, 1 + cfg.scaling.bulletSpeed * n),
      fireRate: Math.min(cap.fireRate ?? 9, 1 + cfg.scaling.fireRate * n),
    };
  }

  private ramp(r: { start: number; perWave: number; max?: number; min?: number }): number {
    let v = r.start + r.perWave * (this.wave - 1);
    if (r.max !== undefined) v = Math.min(r.max, v);
    if (r.min !== undefined) v = Math.max(r.min, v);
    return v;
  }

  private isBossWave(): boolean {
    const cfg = this.endlessCfg();
    return !!cfg?.bossEvery && !!cfg.bossId && this.wave % cfg.bossEvery === 0;
  }

  private processEndless(world: World, delta: number): void {
    const cfg = this.endlessCfg();
    if (!cfg) return;
    this.waveTime += delta;

    const bossWave = this.isBossWave();
    const bossAlive = !!this.boss && this.boss.active;

    // 第 1 波：脚本开场（保证头 10 秒就有东西打、有东西爆）
    if (this.wave === 1 && cfg.opening && this.openingIndex < cfg.opening.length) {
      while (this.openingIndex < cfg.opening.length && this.waveTime >= cfg.opening[this.openingIndex].time) {
        this.spawnWave(world, cfg.opening[this.openingIndex], this.waveMods());
        this.openingIndex++;
      }
    } else {
      this.groupTimer -= delta;
      if (this.groupTimer <= 0) {
        const alive = this.countEnemies(world);
        const cap = Math.round(this.ramp(cfg.maxAlive));
        if (alive >= cap) {
          this.groupTimer = 0.35;
        } else {
          this.spawnEndlessGroup(world, cfg);
          let interval = this.ramp(cfg.groupInterval);
          if (bossWave && bossAlive) interval *= 1.9;
          this.groupTimer = interval * (0.85 + Math.random() * 0.3);
        }
      }
    }

    // 首领波：首领死了再过 2 秒进入下一波；普通波：到时间就进下一波
    if (bossWave) {
      if (!bossAlive && this.boss) {
        if (this.bossClearedAt < 0) this.bossClearedAt = this.waveTime;
        if (this.waveTime - this.bossClearedAt >= 2) this.nextWave(world);
      }
    } else if (this.waveTime >= cfg.waveDuration) {
      this.nextWave(world);
    }
  }

  private nextWave(world: World): void {
    this.wave++;
    this.waveTime = 0;
    this.groupTimer = 1.1;   // 换波的喘息
    this.boss = undefined;
    this.bossClearedAt = -1;
    const bossWave = this.isBossWave();
    world.eventBus.emit('wave_start', { wave: this.wave, boss: bossWave });
    if (bossWave) {
      // 首领先预警 1.6 秒再进场
      this.groupTimer = 3.2;
      this.pending.push({ at: this.levelTime + 1.6, run: () => this.spawnBoss(world) });
    }
  }

  private spawnBoss(world: World): void {
    const cfg = this.endlessCfg();
    if (!cfg?.bossId) return;
    const base = gameData.getEnemy(cfg.bossId);
    if (!base) return;
    this.bossCount++;
    const mods = this.waveMods();
    const hpGrowth = 1 + (cfg.bossHpGrowth ?? 0.6) * (this.bossCount - 1);
    const pr = playRect();
    const entity = this.spawnEnemy(world, base, (pr.left + pr.right) / 2, -base.size - 20,
      { ...mods, hp: mods.hp * hpGrowth, speed: 1, fireRate: Math.min(1.6, mods.fireRate) });
    this.boss = entity;
    world.eventBus.emit('boss_spawn', { entity, name: base.name });
  }

  private pickPoolEntry(pool: EndlessPoolEntry[]): EndlessPoolEntry | undefined {
    const valid = pool.filter(e => (e.minWave ?? 1) <= this.wave && (e.maxWave ?? 1e9) >= this.wave);
    if (!valid.length) return undefined;
    const total = valid.reduce((s, e) => s + e.weight, 0);
    let r = Math.random() * total;
    for (const e of valid) {
      r -= e.weight;
      if (r <= 0) return e;
    }
    return valid[valid.length - 1];
  }

  private spawnEndlessGroup(world: World, cfg: EndlessConfig): void {
    const entry = this.pickPoolEntry(cfg.pool);
    if (!entry) return;
    const base = gameData.getEnemy(entry.id);
    if (!base) return;
    const formations = entry.formations && entry.formations.length ? entry.formations : ['line'];
    const formation = formations[Math.floor(Math.random() * formations.length)];
    let count = Math.round(this.ramp(cfg.groupCount) * (entry.countScale ?? 1) + (Math.random() * 2 - 1));
    count = Math.max(1, Math.min(entry.maxCount ?? 99, count));
    const mods = this.waveMods();

    if (formation === 'loop') {
      this.spawnLoopTrain(world, base, Math.max(4, count), mods);
      return;
    }

    const positions = FormationFactory.create(formation).getPositions(count);
    positions.forEach(p => this.spawnEnemy(world, base, p.x, p.y, mods));
  }

  /** 弧线盘旋纵队：从一侧上方入场，在上半屏画一个圈，再从另一侧飞走 */
  private spawnLoopTrain(world: World, base: EnemyConfig, count: number, mods: SpawnMods): void {
    const pr = playRect();
    const W = pr.right - pr.left;
    const left = Math.random() < 0.5;
    const entryX = pr.left + W * (left ? 0.2 : 0.8);
    const auto = {
      entryPoint: { x: entryX, y: -40 },
      circleCenter: { x: pr.left + W * (left ? 0.38 : 0.62), y: pr.top + GAME_HEIGHT * 0.22 },
      radius: Math.min(150, W * 0.24),
      exitPoint: { x: left ? pr.right + 180 : pr.left - 180, y: pr.top + GAME_HEIGHT * 0.36 },
      minArcDeg: 300,
      exitStartScale: 0.45,
      exitEndScale: 0.6,
    };
    for (let i = 0; i < count; i++) {
      const cfg: EnemyConfig = { ...base, aiParams: { auto } };
      this.pending.push({ at: this.levelTime + i * 0.32, run: () => this.spawnEnemy(world, cfg, entryX, -40, mods) });
    }
  }

  private countEnemies(world: World): number {
    let n = 0;
    for (const e of world.entities) {
      if (!e.active) continue;
      const tag = e.getComponent<Tag>('Tag');
      if (tag && tag.value === EntityType.ENEMY) n++;
    }
    return n;
  }

  /** 按倍率生成一个敌人（血量、速度、武器） */
  spawnEnemy(world: World, base: EnemyConfig, x: number, y: number, mods: SpawnMods): Entity {
    const config: EnemyConfig = (mods.hp === 1 && mods.speed === 1)
      ? base
      : { ...base, hp: Math.round(base.hp * mods.hp), speed: base.speed * mods.speed };
    const entity = createEnemyFromConfig(world, this.stage, x, y, config);
    const data = entity.getComponent<EnemyData>('EnemyData');
    if (data) {
      data.mul = { damage: mods.damage, bulletSpeed: mods.bulletSpeed, fireRate: mods.fireRate };
      if (mods.initialFireDelay !== undefined) data.initialFireDelay = mods.initialFireDelay;
    }
    const weapon = entity.getComponent<Weapon>('Weapon');
    if (weapon) weapon.fireRate *= mods.fireRate;
    // 入场冲刺：直线下落类的敌人先快速冲进画面，再按自己的速度走（不然慢速敌人要好几秒才露头）
    if (y < 0 && (config.aiType === 'straight_down' || config.aiType === 'zigzag')) {
      this.entering.push({ entity, speed: config.speed });
    }
    return entity;
  }

  private updateEntering(): void {
    const top = playRect().top + 30;
    this.entering = this.entering.filter(({ entity, speed }) => {
      if (!entity.active) return false;
      const t = entity.getComponent<any>('Transform');
      const v = entity.getComponent<any>('Velocity');
      if (!t || !v) return false;
      if (t.y < top) {
        v.vy = Math.max(speed, 420);
        return true;
      }
      v.vy = speed;
      return false;
    });
  }

  /** 当前波数（无尽模式） */
  getWave(): number {
    return this.wave;
  }

  getBoss(): Entity | undefined {
    return this.boss && this.boss.active ? this.boss : undefined;
  }

  // ---------------------------------------------------------------------------
  // 脚本波次 / 算法生成（原有模式）
  // ---------------------------------------------------------------------------

  private checkWaveScriptCompletion(world: World): void {
    if (!this.currentLevel || !this.currentLevel.waves) return;
    const allWavesSpawned = this.waveIndex >= this.currentLevel.waves.length && this.pending.length === 0;
    if (allWavesSpawned && this.countEnemies(world) === 0) {
      LevelManager.enterCleanupPhase();
      this.isLevelActive = false;
    }
  }

  private processScriptedWaves(world: World): void {
    if (!this.currentLevel || !this.currentLevel.waves) return;
    const waves = this.currentLevel.waves;
    while (this.waveIndex < waves.length) {
      const wave = waves[this.waveIndex];
      if (this.levelTime >= wave.time) {
        this.spawnWave(world, wave, NO_MODS);
        this.waveIndex++;
        LevelManager.setCurrentWaveIndex(this.waveIndex);
      } else {
        break;
      }
    }
  }

  /**
   * 生成一个脚本波次（叠加关卡 / 波次倍率）
   */
  private spawnWave(world: World, wave: WaveConfig, baseMods: SpawnMods): void {
    const formation = FormationFactory.create(wave.formation || 'random', wave.formation_params);
    const positions = formation.getPositions(wave.count);
    const g = this.currentLevel?.globalMultipliers;
    const mods: SpawnMods = {
      hp: baseMods.hp * (wave.enemyMultipliers?.hp ?? 1) * (g?.enemy?.hp ?? 1),
      speed: baseMods.speed * (wave.enemyMultipliers?.speed ?? 1) * (g?.enemy?.speed ?? 1),
      damage: baseMods.damage * (wave.weaponMultipliers?.damage ?? 1) * (g?.weapon?.damage ?? 1),
      bulletSpeed: baseMods.bulletSpeed * (wave.weaponMultipliers?.bulletSpeed ?? 1) * (g?.weapon?.bulletSpeed ?? 1),
      fireRate: baseMods.fireRate * (wave.weaponMultipliers?.fireRate ?? 1) * (g?.weapon?.fireRate ?? 1),
      initialFireDelay: wave.initialFireDelay ?? this.currentLevel?.globalInitialFireDelay,
    };

    for (let i = 0; i < wave.count; i++) {
      const enemyEntry = wave.enemies[i % wave.enemies.length];
      const pos = positions[i];
      if (!pos) continue;
      const doSpawn = () => {
        const cfg = resolveEnemyConfig(enemyEntry);
        if (cfg) this.spawnEnemy(world, cfg, pos.x, pos.y, mods);
      };
      if (wave.interval && wave.interval > 0 && i > 0) {
        this.pending.push({ at: this.levelTime + i * wave.interval, run: doSpawn });
      } else {
        doSpawn();
      }
    }
  }

  private processAlgorithmicSpawn(world: World, delta: number): void {
    if (!this.currentLevel || !this.currentLevel.enemyPool) return;
    const scale = this.currentLevel.difficultyScale || 1.05;
    this.difficultyMultiplier = Math.pow(scale, this.levelTime / 60);
    const spawnInterval = 2.0 / Math.min(this.difficultyMultiplier, 3);
    this.algorithmSpawnTimer += delta;
    if (this.algorithmSpawnTimer >= spawnInterval) {
      this.algorithmSpawnTimer = 0;
      const count = Math.floor(1 + this.difficultyMultiplier / 2);
      this.spawnFromPool(world, this.currentLevel.enemyPool, count);
    }
  }

  private spawnFromPool(world: World, pool: EnemyPoolEntry[], count: number): void {
    const validPool = pool.filter(entry => {
      if (entry.minTime && this.levelTime < entry.minTime) return false;
      if (entry.maxTime && this.levelTime > entry.maxTime) return false;
      if (entry.minDifficulty && this.difficultyMultiplier < entry.minDifficulty) return false;
      return true;
    });
    if (validPool.length === 0) return;
    const totalWeight = validPool.reduce((sum, entry) => sum + entry.weight, 0);
    const pr = playRect();
    for (let i = 0; i < count; i++) {
      let random = Math.random() * totalWeight;
      let selected: EnemyPoolEntry | undefined;
      for (const entry of validPool) {
        random -= entry.weight;
        if (random <= 0) {
          selected = entry;
          break;
        }
      }
      if (selected) {
        const enemyConfig = gameData.getEnemy(selected.id);
        if (enemyConfig) {
          const x = pr.left + 30 + Math.random() * (pr.right - pr.left - 60);
          this.spawnEnemy(world, enemyConfig, x, -50, NO_MODS);
        }
      }
    }
  }

  private completeLevel(world: World): void {
    this.isLevelActive = false;
    world.eventBus.emit('level_complete', {
      levelId: this.currentLevel?.id,
      time: this.levelTime,
      success: true
    });
  }

  getLevelTime(): number {
    return this.levelTime;
  }

  getCurrentLevel(): LevelConfig | undefined {
    return this.currentLevel;
  }

  isActive(): boolean {
    return this.isLevelActive;
  }
}

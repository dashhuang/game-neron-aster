/**
 * PickupSystem - 拾取系统
 * 处理经验磁吸和拾取、修理包
 *
 * 改动：
 * - 升级所需经验读 players.json 里玩家自己的 levelUpXPBase / levelUpXPScale（以前写死用全局常量）。
 * - 一次吃到的经验够升好几级时逐级结算（以前只升一级，多出来的经验会让经验条溢出）。
 * - 磁吸越靠近越快（原来固定 200，比飞机还慢，吸不过来）。
 * - 新增修理包（HealOrb）。
 */

import { System, World, Events } from '../core/ECS';
import { Transform } from '../components/Transform';
import { Velocity } from '../components/Velocity';
import { XPShard, PlayerXP } from '../components/XP';
import { Tag } from '../components/Tag';
import { Health } from '../components/Health';
import { PlayerData } from '../components/PlayerData';
import { EntityType, GAME_CONFIG, SCALE_FACTOR } from '../config/constants';
import { PlayerStats } from '../components/PlayerStats';
import { gameData } from '../data/DataLoader';

export interface HealOrb {
  type: 'HealOrb';
  amount: number;
}

export function xpForLevel(level: number, base: number, scale: number): number {
  return Math.floor(base * Math.pow(scale, level - 1));
}

export class PickupSystem extends System {
  update(world: World, delta: number): void {
    let player = undefined as any;
    for (const e of world.entities) {
      if (!e.active) continue;
      const tag = e.getComponent<Tag>('Tag');
      if (tag && tag.value === EntityType.PLAYER) { player = e; break; }
    }
    if (!player) return;

    const playerTransform = player.getComponent('Transform') as Transform;
    const playerXP = player.getComponent('PlayerXP') as PlayerXP | undefined;
    const playerStats = player.getComponent('PlayerStats') as PlayerStats | undefined;
    const playerData = player.getComponent('PlayerData') as PlayerData | undefined;
    const pcfg = playerData ? gameData.getPlayer(playerData.configId) : undefined;
    const xpBase = pcfg?.levelUpXPBase ?? GAME_CONFIG.LEVEL_UP_XP_BASE;
    const xpScale = pcfg?.levelUpXPScale ?? GAME_CONFIG.LEVEL_UP_XP_SCALE;
    const pickupDistance = 22 * SCALE_FACTOR;

    for (const item of world.entities) {
      if (!item.active) continue;
      const tag = item.getComponent<Tag>('Tag');
      if (!tag || (tag.value !== EntityType.XP_SHARD && tag.value !== EntityType.PICKUP)) continue;
      const t = item.getComponent<Transform>('Transform');
      const v = item.getComponent<Velocity>('Velocity');
      if (!t || !v) continue;

      const dx = playerTransform.x - t.x;
      const dy = playerTransform.y - t.y;
      const distance = Math.sqrt(dx * dx + dy * dy) || 0.001;

      const shard = item.getComponent<XPShard>('XPShard');
      const heal = item.getComponent<HealOrb>('HealOrb' as any) as HealOrb | undefined;
      const baseRange = shard ? shard.magnetRange : 140;
      const range = Math.max(baseRange, playerStats ? playerStats.magnetRange || 0 : 0);

      // 经验星掉出来约 1.5 秒后自动飞向飞机（手机上不用追着星星跑，升级节奏也稳定）
      if (shard) {
        const age = ((shard as any).age = ((shard as any).age ?? 0) + delta);
        // 磁力增强升级让它更早飞过来
        if (age > 1.5 * Math.min(1, 156 / Math.max(1, range))) shard.isMagnetized = true;
      }
      if (distance < range || (shard && shard.isMagnetized)) {
        if (shard) shard.isMagnetized = true;
        // 越近越快，被吸住后不会再掉队
        const speed = GAME_CONFIG.XP_MOVE_SPEED * (1.6 - Math.min(1, distance / range) * 0.9);
        const k = Math.min(1, delta * 10);
        v.vx += ((dx / distance) * speed - v.vx) * k;
        v.vy += ((dy / distance) * speed - v.vy) * k;
      }

      if (distance >= pickupDistance) continue;

      if (shard && playerXP) {
        const xpMul = playerStats ? playerStats.xpGainMultiplier || 1 : 1;
        const gained = Math.max(1, Math.round(shard.amount * xpMul));
        playerXP.current += gained;
        world.eventBus.emit(Events.PICKUP, { type: 'xp', amount: gained, x: t.x, y: t.y });
        while (playerXP.current >= playerXP.nextLevelXP) {
          playerXP.current -= playerXP.nextLevelXP;
          playerXP.level += 1;
          playerXP.nextLevelXP = xpForLevel(playerXP.level, xpBase, xpScale);
          world.eventBus.emit(Events.LEVEL_UP, { level: playerXP.level });
        }
      } else if (heal) {
        const health = player.getComponent('Health') as Health | undefined;
        if (health) {
          const before = health.current;
          health.current = Math.min(health.max, health.current + heal.amount);
          world.eventBus.emit(Events.PICKUP, { type: 'heal', amount: Math.round(health.current - before), x: t.x, y: t.y });
        }
      }
      item.destroy();
    }
  }
}

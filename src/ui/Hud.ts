/**
 * Hud - DOM 界面层：分数、血量、经验、波次、首领血条、升级卡、结算、标题
 * 用 DOM 而不是画布文字：系统字体清晰、按安全区排版简单（CSS 变量）、点按区域大。
 * 所有写入都先比较旧值，避免每帧改 DOM。
 */

import type { UpgradeOption } from '../systems/UpgradeSystem';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface OverStats {
  score: number;
  best: number;
  newBest: boolean;
  kills: number;
  wave: number;
  level: number;
  time: number;
  maxCombo: number;
  ai: boolean;
}

const RARITY_NAME: Record<string, string> = { common: '普通', rare: '稀有', epic: '史诗' };
const ICON: Record<string, string> = {
  damage_boost: '火', firerate_boost: '速', bullet_speed_boost: '疾', bullet_size_boost: '巨',
  pierce_add: '穿', chain_add: '弹', hp_boost: '甲', speed_boost: '翼', magnet_boost: '磁',
  xp_boost: '经', companion_drone: '僚', split_shot: '散', repair: '修',
};

function fmtTime(t: number): string {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class Hud {
  private last: Record<string, string | number | boolean> = {};
  private scoreEl = $('score');
  private comboEl = $('combo');
  private waveEl = $('wave');
  private bestEl = $('best');
  private hpFill = $('hpFill');
  private hpText = $('hpText');
  private hpBox = $('hpBox');
  private xpFill = $('xpFill');
  private lvEl = $('lv');
  private bossBar = $('bossbar');
  private bossName = $('bossName');
  private bossFill = $('bossFill');
  private banner = $('banner');
  private vignette = $('vignette');
  private cards = $('cards');
  private cardList = $('cardList');
  private cardTitle = $('cardTitle');
  private over = $('over');
  private title = $('title');
  private bannerTimer = 0;
  private shownScore = 0;
  private targetScore = 0;

  private set(key: string, value: string | number | boolean, apply: () => void): void {
    if (this.last[key] === value) return;
    this.last[key] = value;
    apply();
  }

  /** 分数滚动：每帧往目标值靠 */
  tick(delta: number): void {
    if (this.shownScore !== this.targetScore) {
      const diff = this.targetScore - this.shownScore;
      const step = Math.max(1, Math.ceil(Math.abs(diff) * Math.min(1, delta * 12)));
      this.shownScore = diff > 0 ? Math.min(this.targetScore, this.shownScore + step) : this.targetScore;
      this.scoreEl.textContent = String(this.shownScore);
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= delta;
      if (this.bannerTimer <= 0) this.banner.classList.remove('on');
    }
  }

  setScore(score: number, instant = false): void {
    if (score > this.targetScore && !instant) {
      this.scoreEl.classList.remove('bump');
      void this.scoreEl.offsetWidth;
      this.scoreEl.classList.add('bump');
    }
    this.targetScore = score;
    if (instant) {
      this.shownScore = score;
      this.scoreEl.textContent = String(score);
    }
  }

  setCombo(combo: number, mul: number): void {
    const text = combo >= 3 ? `${combo} 连击 ×${mul.toFixed(1)}` : '';
    this.set('combo', text, () => {
      this.comboEl.textContent = text;
      this.comboEl.classList.toggle('on', !!text);
    });
  }

  setWave(wave: number, boss: boolean): void {
    this.set('wave', `${wave}${boss}`, () => {
      this.waveEl.textContent = boss ? `第 ${wave} 波 · 首领` : `第 ${wave} 波`;
      this.waveEl.classList.toggle('boss', boss);
    });
  }

  setBest(best: number, label = '最高'): void {
    this.set('best', `${label}${best}`, () => { this.bestEl.textContent = `${label} ${best}`; });
  }

  setHP(cur: number, max: number): void {
    const c = Math.max(0, Math.ceil(cur));
    const m = Math.round(max);
    this.set('hp', `${c}/${m}`, () => {
      const f = m > 0 ? c / m : 0;
      this.hpFill.style.transform = `scaleX(${f.toFixed(3)})`;
      this.hpText.textContent = String(c);
      this.hpBox.classList.toggle('low', f <= 0.3);
    });
  }

  setXP(cur: number, next: number, level: number): void {
    const f = next > 0 ? Math.min(1, cur / next) : 0;
    this.set('xp', `${f.toFixed(3)}:${level}`, () => {
      this.xpFill.style.transform = `scaleX(${f.toFixed(3)})`;
      this.lvEl.textContent = `Lv.${level}`;
    });
  }

  setBoss(name: string | null, frac: number): void {
    this.set('boss', name ? `${name}${frac.toFixed(3)}` : '', () => {
      this.bossBar.hidden = !name;
      if (name) {
        this.bossName.textContent = name;
        this.bossFill.style.transform = `scaleX(${Math.max(0, frac).toFixed(3)})`;
      }
    });
  }

  showBanner(text: string, sub = '', cls = '', seconds = 1.6): void {
    this.banner.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = text;
    this.banner.appendChild(b);
    if (sub) {
      const s = document.createElement('span');
      s.textContent = sub;
      this.banner.appendChild(s);
    }
    this.banner.className = cls;
    void this.banner.offsetWidth;
    this.banner.classList.add('on');
    this.bannerTimer = seconds;
  }

  hurt(): void {
    this.vignette.classList.remove('on');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('on');
  }

  flash(cls: string): void {
    this.vignette.className = '';
    void this.vignette.offsetWidth;
    this.vignette.className = cls;
  }

  // ---------------- 升级卡 ----------------

  showCards(options: UpgradeOption[], level: number, onPick: (i: number) => void): HTMLElement[] {
    this.cardTitle.textContent = `升到 Lv.${level} · 选一个强化`;
    this.cardList.innerHTML = '';
    this.cardList.classList.remove('locked');
    const els: HTMLElement[] = [];
    options.forEach((o, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `card ${o.rarity}`;
      el.style.animationDelay = `${i * 60}ms`;
      const icon = document.createElement('i');
      icon.textContent = ICON[o.id] ?? o.displayName.slice(0, 1);
      const body = document.createElement('div');
      const name = document.createElement('b');
      const baseName = o.displayName.replace(/ (New|Max|Lv\. \d+)$/, '');
      name.textContent = baseName;
      const tag = document.createElement('em');
      tag.textContent = o.nextLevel === 1 ? '新' : (o.nextLevel >= o.maxLevel ? '满级' : `Lv.${o.nextLevel}`);
      name.appendChild(tag);
      const desc = document.createElement('span');
      desc.textContent = o.description.replace(/（Max）/, '');
      const pips = document.createElement('u');
      for (let k = 1; k <= o.maxLevel; k++) {
        const p = document.createElement('s');
        if (k <= o.nextLevel) p.className = 'on';
        pips.appendChild(p);
      }
      const rar = document.createElement('small');
      rar.textContent = RARITY_NAME[o.rarity] ?? '';
      body.append(name, desc, pips);
      el.append(icon, body, rar);
      el.addEventListener('click', () => {
        if (this.cards.hidden || this.cardList.classList.contains('locked')) return;
        el.classList.add('picked');
        onPick(i);
      });
      this.cardList.appendChild(el);
      els.push(el);
    });
    this.cards.hidden = false;
    return els;
  }

  hideCards(): void {
    this.cards.hidden = true;
    this.cardList.innerHTML = '';
  }

  /** 选中一张后整排锁住（收卡动画期间不能再选第二张） */
  lockCards(): void {
    this.cardList.classList.add('locked');
  }

  cardElements(): HTMLElement[] {
    return Array.from(this.cardList.querySelectorAll<HTMLElement>('.card'));
  }

  // ---------------- 结算 ----------------

  showOver(st: OverStats, onAgain: () => void): HTMLElement {
    $('overScore').textContent = String(st.score);
    $('overBest').textContent = st.newBest ? '新纪录！' : `最高 ${st.best}`;
    $('overBest').classList.toggle('new', st.newBest);
    $('overStats').innerHTML = '';
    const rows: Array<[string, string]> = [
      ['击落', String(st.kills)],
      ['波次', `第 ${st.wave} 波`],
      ['等级', `Lv.${st.level}`],
      ['存活', fmtTime(st.time)],
      ['最高连击', String(st.maxCombo)],
    ];
    for (const [k, v] of rows) {
      const d = document.createElement('div');
      const a = document.createElement('span');
      a.textContent = k;
      const b = document.createElement('b');
      b.textContent = v;
      d.append(a, b);
      $('overStats').appendChild(d);
    }
    $('overHint').textContent = st.ai ? 'AI 马上再来一局 · 点一下自己来' : '拖动屏幕操控战机，打得越久分越高';
    const btn = $<HTMLButtonElement>('again');
    btn.onclick = () => { if (!this.over.hidden) onAgain(); };
    this.over.hidden = false;
    return btn;
  }

  isOverShown(): boolean {
    return !this.over.hidden;
  }

  hideOver(): void {
    this.over.hidden = true;
  }

  // ---------------- 标题（单独打开时） ----------------

  showTitle(best: number, onStart: () => void): void {
    $('titleBest').textContent = best > 0 ? `最高 ${best}` : '';
    this.title.hidden = false;
    const go = (e: Event) => {
      e.preventDefault();
      this.title.removeEventListener('pointerdown', go);
      this.title.hidden = true;
      onStart();
    };
    this.title.addEventListener('pointerdown', go);
  }
}

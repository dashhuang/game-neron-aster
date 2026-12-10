/**
 * HoverStrafeBehavior - 首领：降到上方一定高度后悬停，左右来回平移
 * aiParams: { hoverY: 0..1（相对玩法区高度）, strafeSpeed: 像素/秒 }
 */

import { AIBehavior } from './AIBehavior';
import { Entity, World } from '../core/ECS';
import { AI } from '../components/AI';
import { Velocity } from '../components/Velocity';
import { Transform } from '../components/Transform';
import { GAME_HEIGHT, playRect } from '../config/constants';

export class HoverStrafeBehavior implements AIBehavior {
  update(entity: Entity, _world: World, delta: number): void {
    const v = entity.getComponent<Velocity>('Velocity');
    const t = entity.getComponent<Transform>('Transform');
    const ai = entity.getComponent<AI>('AI');
    if (!v || !t || !ai) return;
    const st = ai.state || (ai.state = { time: 0, dir: 1 });
    const pr = playRect();
    const hoverY = pr.top + (ai.params?.hoverY ?? 0.2) * (GAME_HEIGHT - pr.top);
    const strafe = ai.params?.strafeSpeed ?? 100;
    st.time = (st.time || 0) + delta;
    t.rotation = Math.sin(st.time * 0.8) * 0.25;   // 慢慢转，像在警戒

    if (t.y < hoverY) {
      v.vx = 0;
      v.vy = Math.max(60, (hoverY - t.y) * 1.6);
      return;
    }
    v.vy = Math.sin(st.time * 1.3) * 18;   // 上下轻轻浮动
    const margin = 70;
    if (t.x < pr.left + margin) st.dir = 1;
    if (t.x > pr.right - margin) st.dir = -1;
    v.vx = st.dir * strafe * (0.75 + 0.25 * Math.sin(st.time * 0.9));
  }

  initialize(): any {
    return { time: 0, dir: Math.random() < 0.5 ? -1 : 1 };
  }
}

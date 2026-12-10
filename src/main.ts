/**
 * 霓虹战机 Neon Aster - 主入口
 */

// 必须最先：信息流存档桥要在任何代码读 localStorage 之前装好
import './feed/Feed';
import { GameEngine } from './core/Engine';

async function main() {
  const engine = new GameEngine();
  await engine.init();
}

main().catch(error => {
  console.error('游戏启动失败:', error);
});

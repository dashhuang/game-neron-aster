import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径：构建产物可以放在任意子目录（XD Games 的 games/neon-aster/）
  base: './',
  server: {
    host: '0.0.0.0',  // 允许局域网访问
    port: 3000,
    open: true
  },
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  }
});

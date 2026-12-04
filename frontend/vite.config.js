import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

export default defineConfig({
  plugins: [react(), basicSsl()],
  server: {
    // host: true 让 vite 监听所有网卡，手机通过局域网 IP 才能访问到
    host: true,
    port: 5174,
    // https: true 由 @vitejs/plugin-basic-ssl 提供，手机浏览器只有 HTTPS 才允许调摄像头
    proxy: {
      '/api': {
        // 默认指向本地后端（显式 IPv4，避免 localhost 解析到 IPv6 导致代理 500）。
        // 仍可用环境变量 VITE_API_TARGET 覆盖（如后端不在 8001）。
        target: process.env.VITE_API_TARGET || 'http://127.0.0.1:8001',
        changeOrigin: true,
      },
    },
  },
})

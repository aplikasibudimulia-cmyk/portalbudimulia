import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import path from 'path'

export default defineConfig({
  plugins: [react(), basicSsl()],
  server: {
    port: 5177,
    https: true,
    host: true, // expose ke jaringan lokal (HP bisa akses)
  },
  resolve: {
    alias: {
      stream: path.resolve('src/utils/streamMock.js'),
      '@tabler/icons-react': '@tabler/icons-react/dist/esm/icons/index.mjs',
    },
  },
  build: {
    target: 'es2018',
    rollupOptions: {
      output: {
      },
    },
  },
})

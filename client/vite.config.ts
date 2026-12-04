import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // binds 0.0.0.0 so other devices on the same Wi-Fi (e.g. your phone) can reach it
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
})

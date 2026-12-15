import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const base = process.env.SPENDSIFT_BASE || '/herramientas/spendsift/'
if (!/^\/(?:[\w.-]+\/)*$/.test(base) || base.split('/').some(part => part === '..' || part === '.')) {
  throw new Error('SPENDSIFT_BASE must be an absolute directory path ending in /')
}
export default defineConfig({
  base,
  plugins: [react()],
  build: {target:'es2022'},
  preview: {host:'localhost', port:4176, strictPort:true},
})

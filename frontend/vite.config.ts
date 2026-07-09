import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'esnext',
    rollupOptions: {
      // The MuJoCo WASM is served verbatim from public/vendor/ and pulled in at
      // runtime via a dynamic import. Mark it external so Rollup leaves that
      // import as a runtime fetch instead of trying to resolve/bundle it.
      external: (id) => id.includes('/vendor/mujoco/mujoco_wasm.js'),
    },
  },
})

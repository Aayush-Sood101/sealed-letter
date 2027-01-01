import { defineConfig } from 'vite'

export default defineConfig({
  // The page verifies the chain with the same code the edge functions use.
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022' },
})

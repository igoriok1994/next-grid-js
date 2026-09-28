import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    dts({ include: ['src'], exclude: ['src/main.ts'] }),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'NextGrid',
      formats: ['es', 'umd'],
      fileName: (format) => `next-grid-js.${format === 'es' ? 'js' : 'umd.cjs'}`,
      cssFileName: 'next-grid-js',
    },
  },
});

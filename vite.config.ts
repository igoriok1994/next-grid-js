import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { resolve } from 'path';

// Two library builds share `dist`:
// - default: ES modules for `.`, `./core`, `./clipboard`, `./export`, `./detail`, `./full-width`,
//   `./grouping`, `./pivot`, `./remote`, `./spans`, `./themes` and `./locale/ru`, with shared chunks so an application that imports several entries loads
//   the core once, plus the type declarations;
// - `--mode umd`: the UMD build of `.` only.
export default defineConfig(({ mode }) =>
    mode === 'umd'
        ? {
              build: {
                  emptyOutDir: false,
                  lib: {
                      entry: resolve(__dirname, 'src/index.ts'),
                      name: 'NextGrid',
                      formats: ['umd'],
                      fileName: (): string => 'next-grid-js.umd.cjs',
                      cssFileName: 'next-grid-js',
                  },
              },
          }
        : {
              plugins: [dts({ include: ['src'], exclude: ['src/main.ts'] })],
              build: {
                  lib: {
                      entry: {
                          'next-grid-js': resolve(__dirname, 'src/index.ts'),
                          core: resolve(__dirname, 'src/core.ts'),
                          clipboard: resolve(__dirname, 'src/clipboard.ts'),
                          export: resolve(__dirname, 'src/export.ts'),
                          detail: resolve(__dirname, 'src/detail.ts'),
                          'full-width': resolve(__dirname, 'src/full-width.ts'),
                          grouping: resolve(__dirname, 'src/grouping.ts'),
                          pivot: resolve(__dirname, 'src/pivot.ts'),
                          remote: resolve(__dirname, 'src/remote.ts'),
                          spans: resolve(__dirname, 'src/spans.ts'),
                          themes: resolve(__dirname, 'src/themes.ts'),
                          'locale/ru': resolve(__dirname, 'src/locale/ru.ts'),
                      },
                      formats: ['es'],
                      fileName: (_format, name): string => `${name}.js`,
                      cssFileName: 'next-grid-js',
                  },
              },
          },
);

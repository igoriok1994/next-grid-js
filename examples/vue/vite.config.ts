import { defineConfig } from 'vite';

// Without `@vitejs/plugin-vue` (the example uses render functions), set Vue's compile-time flags.
export default defineConfig({
    define: {
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
});

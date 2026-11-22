import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        rules: {
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/explicit-function-return-type': 'warn',
        },
    },
    {
        // Untyped Node tooling: declare its runtime globals instead of adding a dependency.
        files: ['scripts/**/*.mjs'],
        languageOptions: {
            globals: {
                process: 'readonly',
                console: 'readonly',
                URL: 'readonly',
                Buffer: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                window: 'readonly',
                document: 'readonly',
                innerWidth: 'readonly',
                innerHeight: 'readonly',
                devicePixelRatio: 'readonly',
                requestAnimationFrame: 'readonly',
            },
        },
        rules: { '@typescript-eslint/explicit-function-return-type': 'off' },
    },
);

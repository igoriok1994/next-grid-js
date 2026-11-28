import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        // Generated output, local evidence and tool state; everything else in the repository is linted.
        ignores: [
            'dist/',
            'storybook-static/',
            'agent_sandbox/',
            'test-results/',
            'playwright-report/',
            '.agents/',
            '.claude/',
            '.idea/',
            '.playwright/',
            '.superpowers/',
            '.wrangler/',
        ],
    },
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

import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        // Generated output, local evidence and tool state; everything else in the repository is linted.
        ignores: [
            '**/dist/',
            'storybook-static/',
            'storybook-site-static/',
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
        // Site examples are copied into applications: inline callbacks read better without
        // return types, and exported functions keep theirs.
        files: ['stories-site/**/*.ts'],
        rules: {
            '@typescript-eslint/explicit-function-return-type': [
                'warn',
                { allowExpressions: true, allowTypedFunctionExpressions: true },
            ],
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
    {
        // Consumer fixtures that scripts/test-package.mjs runs in Node against the packed package.
        files: ['tests/package-consumer/**/*.{js,mjs,cjs}'],
        languageOptions: {
            globals: {
                require: 'readonly',
                module: 'writable',
                __dirname: 'readonly',
                process: 'readonly',
                console: 'readonly',
                document: 'readonly',
            },
        },
        rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
);

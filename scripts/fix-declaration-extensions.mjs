// Rewrites relative module specifiers in the emitted declarations (dist/**/*.d.ts) to the form
// that every TypeScript module resolution accepts: `./grid/Grid` and `./grid/Grid.ts` become
// `./grid/Grid.js`, and a directory import becomes `./dir/index.js`. Without it the package has no
// usable types under `moduleResolution: node16` or `nodenext`. Runs after `vite build`.
//
//   node scripts/fix-declaration-extensions.mjs [dist]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(repo, process.argv[2] ?? 'dist');
// `from '…'`, `import('…')` and `import '…'` with a relative specifier.
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g;

function declarations(dir) {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return declarations(path);
        return name.endsWith('.d.ts') ? [path] : [];
    });
}

/** The `.js` specifier whose declaration exists next to `file`, or null. */
function rewrite(file, specifier) {
    if (specifier.endsWith('.js')) return specifier;
    const bare = specifier.replace(/\.(ts|tsx|mts)$/, '');
    const base = resolve(dirname(file), bare);
    if (existsSync(`${base}.d.ts`)) return `${bare}.js`;
    if (existsSync(join(base, 'index.d.ts'))) return `${bare}/index.js`;
    return null;
}

const missing = [];
let changed = 0;
for (const file of declarations(root)) {
    const text = readFileSync(file, 'utf8');
    const next = text.replace(SPECIFIER, (match, head, quote, specifier) => {
        const target = rewrite(file, specifier);
        if (target === null) {
            missing.push(`${file}: ${specifier}`);
            return match;
        }
        return `${head}${quote}${target}${quote}`;
    });
    if (next !== text) {
        writeFileSync(file, next);
        changed++;
    }
}
if (missing.length) {
    console.error(`Unresolved declaration imports:\n${missing.join('\n')}`);
    process.exit(1);
}
console.log(`Declaration imports: ${changed} files rewritten`);

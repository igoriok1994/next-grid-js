// Serves a built folder over HTTP for the browser suites: node scripts/serve-static.mjs <dir> <port>
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const [directory, port] = process.argv.slice(2);
if (!directory || !port) {
    console.error('Usage: node scripts/serve-static.mjs <dir> <port>');
    process.exit(2);
}
const root = resolve(directory);
const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) {
        response.writeHead(403).end();
        return;
    }
    try {
        if (statSync(file).isDirectory()) file = join(file, 'index.html');
        statSync(file);
    } catch {
        response.writeHead(404).end();
        return;
    }
    response.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
    });
    createReadStream(file).pipe(response);
}).listen(Number(port), '127.0.0.1', () => {
    console.log(`Serving ${root} on http://127.0.0.1:${port}`);
});

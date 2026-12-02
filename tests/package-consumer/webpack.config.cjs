// webpack 5 build of the consumer application (app/main.js) on the installed package.
const path = require('node:path');

module.exports = {
    mode: 'production',
    entry: './app/main.js',
    output: { path: path.resolve(__dirname, 'webpack-dist'), clean: true },
    module: { rules: [{ test: /\.css$/, use: ['style-loader', 'css-loader'] }] },
    performance: { hints: false },
};

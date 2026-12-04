// webpack 5 builds of consumer applications on the installed packages: app/main.js (every entry
// and the stylesheet) and app/angular.js (the Angular adapter, linked here).
const path = require('node:path');
const { DefinePlugin } = require('webpack');

module.exports = {
    mode: 'production',
    entry: { main: './app/main.js', angular: './app/angular.js' },
    output: { path: path.resolve(__dirname, 'webpack-dist'), filename: '[name].js', clean: true },
    module: {
        rules: [
            { test: /\.css$/, use: ['style-loader', 'css-loader'] },
            { test: /\.m?js$/, loader: path.resolve(__dirname, 'angular-linker-loader.cjs') },
        ],
    },
    // Angular's production flag, as the Angular CLI sets it.
    plugins: [new DefinePlugin({ ngDevMode: 'false' })],
    performance: { hints: false },
};

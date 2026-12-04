// A webpack loader that runs the Angular linker over partial declarations (`ɵɵngDeclare*`): those
// of Angular's own packages and of the installed `next-grid-angular`.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- plain JavaScript
module.exports = function angularLinkerLoader(source) {
    if (!source.includes('ngDeclare')) return source;
    const callback = this.async();
    Promise.all([import('@babel/core'), import('@angular/compiler-cli/linker/babel')])
        .then(([babel, linker]) =>
            (babel.default ?? babel).transformAsync(source, {
                filename: this.resourcePath,
                plugins: [linker.default],
                babelrc: false,
                configFile: false,
                compact: false,
            }),
        )
        .then((result) => callback(null, result.code), callback);
};

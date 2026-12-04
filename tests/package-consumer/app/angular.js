// A webpack build of the installed Angular adapter. webpack.config.cjs runs the Angular linker, as
// an application built with webpack but without the Angular CLI must; the package browser suite
// loads the bundle and checks that `<next-grid>` renders its rows.
import { createComponent, provideZonelessChangeDetection } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { NextGrid } from 'next-grid-angular';
import 'next-grid-js/styles.css';

createApplication({ providers: [provideZonelessChangeDetection()] }).then((app) => {
    const ref = createComponent(NextGrid, {
        environmentInjector: app.injector,
        hostElement: document.getElementById('app'),
    });
    ref.setInput('columnDefs', [{ colId: 'name', key: 'name', name: 'Name' }]);
    ref.setInput('rowData', [{ name: 'Linked' }, { name: 'By webpack' }]);
    ref.instance.gridReady.subscribe(() => {
        globalThis.angularWebpack = { ready: true };
    });
    app.attachView(ref.hostView);
    app.tick();
});

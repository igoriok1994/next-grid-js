// Loaded by the fixture server in Node (`ssrLoadModule`), compiled in JIT like the page fixtures.
import '@angular/compiler';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { App } from './angular-ssr-app.ts';

/** The document with the application rendered on the server, ready to hydrate. */
export const render = (document: string): Promise<string> =>
    renderApplication(
        (context) =>
            bootstrapApplication(
                App,
                {
                    providers: [
                        provideServerRendering(),
                        provideZonelessChangeDetection(),
                        provideClientHydration(),
                    ],
                },
                context,
            ),
        { document, url: 'http://localhost/angular-ssr', allowedHosts: ['localhost'] },
    );

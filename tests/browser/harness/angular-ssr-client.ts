// Angular compiles the adapter and the fixture components in the page (JIT): see vite.config.ts.
import '@angular/compiler';
import { provideZonelessChangeDetection, type ApplicationRef } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import 'next-grid-js/styles.css';
import { App } from './angular-ssr-app.ts';

/** Hydrates the markup `/angular-ssr` rendered on the server. */
const app: ApplicationRef = await bootstrapApplication(App, {
    providers: [provideZonelessChangeDetection(), provideClientHydration()],
});

const root = (): App => app.components[0]!.instance as App;

export const angularSsr = {
    hasGrid: (): boolean => Boolean(root().grid),
    destroy: (): void => app.destroy(),
};

declare global {
    interface Window {
        angularSsr: typeof angularSsr;
    }
}

window.angularSsr = angularSsr;

import { mount } from 'svelte';
import 'next-grid-js/styles.css';
import App from './App.svelte';

mount(App, { target: document.querySelector('#app')! });

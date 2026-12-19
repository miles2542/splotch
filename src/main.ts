import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';

const target = document.getElementById('app')!;
const pathname = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : '';

let app: ReturnType<typeof mount> | undefined;

if (pathname === '/lab') {
  void import('./lab/CalibrationLab.svelte').then(({ default: CalibrationLab }) => {
    app = mount(CalibrationLab, { target });
  });
} else {
  app = mount(App, { target });
}

export default app;

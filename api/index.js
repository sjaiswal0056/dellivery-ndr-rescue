import { createApp } from '../dist/server/index.js';

const { app } = createApp({
  persist: true,
});

export default app;

// Start fetching the separate GPU renderer even on the welcome screen.
export const snowReady = import('./snow-webgl.js').catch(() => null);

const key = 'party:glass';

function supportsGlass() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export const glassAvailable = supportsGlass();

export function initialGlass() {
  try {
    return glassAvailable && localStorage.getItem(key) !== 'css';
  } catch {
    return glassAvailable;
  }
}

export function saveGlass(enabled) {
  try {
    localStorage.setItem(key, enabled ? 'glass' : 'css');
  } catch {
    // The current screen can still switch when storage is blocked.
  }
}

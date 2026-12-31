// A cold browser can spend its first frames compiling shaders and laying out the page.
const WARMUP_MS = 1500;

export function monitorGlass(screen, fallback) {
  let frame = 0;
  let previous = 0;
  let slow = 0;
  let started = 0;
  let readySince = 0;

  function stop() {
    cancelAnimationFrame(frame);
    screen.removeEventListener('webglcontextlost', contextLost, true);
    document.removeEventListener('visibilitychange', reset);
  }

  function disable(reason) {
    stop();
    screen.dataset.glassFallback = reason;
    console.info('[Liquid Glass] CSS fallback:', reason);
    fallback();
  }

  function contextLost() {
    disable('context-lost');
  }

  function reset() {
    previous = slow = 0;
    started = 0;
    readySince = 0;
  }

  function sample(now) {
    if (!document.hidden) {
      const pending = screen.querySelector('[data-glass-host]:not([data-glass-ready]) > canvas.lg-canvas');
      if (pending) {
        started ||= now;
        slow = 0;
        if (now - started > 2000) {
          const host = pending.parentElement;
          const control = host.classList.contains('lg-accordion-item') ? 'accordion'
            : host.matches('button') ? 'button' : 'panel';
          return disable('timeout-' + control);
        }
      } else if (screen.querySelector('canvas.lg-canvas')) {
        started = 0;
        readySince ||= now;
        const elapsed = previous ? now - previous : 0;
        slow = now - readySince >= WARMUP_MS && elapsed > 40 ? slow + Math.min(elapsed, 100) : 0;
        if (slow >= 750) return disable('slow-frames');
      } else {
        reset();
      }
      previous = now;
    }
    frame = requestAnimationFrame(sample);
  }

  screen.addEventListener('webglcontextlost', contextLost, true);
  document.addEventListener('visibilitychange', reset);
  frame = requestAnimationFrame(sample);
  return stop;
}

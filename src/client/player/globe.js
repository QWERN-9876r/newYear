export function mountGlobe(canvas) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const size = 240;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.height = size * scale;
  ctx.scale(scale, scale);
  const flakes = Array.from({ length: 72 }, () => ({
    x: Math.random() * size, y: Math.random() * size,
    radius: 0.6 + Math.random() * 1.7, speed: 8 + Math.random() * 18,
    phase: Math.random() * Math.PI * 2,
  }));
  let frame = 0;
  let previous = 0;
  let gust = 0;

  function draw(now) {
    ctx.clearRect(0, 0, size, size);
    const phase = now / 1000;
    ctx.fillStyle = '#d5eee5';
    ctx.beginPath();
    ctx.ellipse(120, 225, 145, 42, 0, 0, Math.PI * 2);
    ctx.fill();
    for (let tier = 0; tier < 3; tier++) {
      const top = 54 + tier * 32;
      const half = 33 + tier * 14;
      ctx.fillStyle = ['#3caa85', '#288664', '#17644d'][tier];
      ctx.beginPath();
      ctx.moveTo(120, top);
      ctx.lineTo(120 - half, top + 61);
      ctx.quadraticCurveTo(120, top + 74, 120 + half, top + 61);
      ctx.fill();
    }
    ctx.fillStyle = '#ffdb91';
    ctx.font = '28px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('★', 120, 57);
    for (let i = 0; i < 12; i++) {
      const y = 86 + i * 8;
      const x = 120 + Math.sin(i * 2.4) * (y - 55) * 0.35;
      ctx.fillStyle = i % 3 === 0 ? '#ff937f' : '#ffce80';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 5 + 4 * Math.sin(phase * 2 + i);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff';
    for (const flake of flakes) {
      ctx.globalAlpha = 0.35 + flake.radius / 4;
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - previous < 32) return;
    const dt = previous ? Math.min(0.06, (now - previous) / 1000) : 0;
    previous = now;
    gust *= Math.exp(-dt * 1.4);
    for (const flake of flakes) {
      const drift = Math.sin(now / 900 + flake.phase) * 8;
      flake.x = (flake.x + (drift - (flake.y - 120) * gust) * dt + size) % size;
      flake.y = (flake.y + (flake.speed + (flake.x - 120) * gust) * dt + size) % size;
    }
    draw(now);
  }

  function sync() {
    cancelAnimationFrame(frame);
    previous = 0;
    if (!document.hidden && !reduced.matches) frame = requestAnimationFrame(tick);
  }
  draw(0);
  sync();
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  return {
    shake() {
      if (!reduced.matches) gust = 4;
    },
    dispose() {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync);
    },
  };
}

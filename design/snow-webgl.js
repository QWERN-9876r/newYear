export function createWinterSnow(canvas, { storm = false, duration = 2400, density = 1, pixelBudget = 1_450_000 } = {}) {
  const layer = canvas.parentElement;
  const fallback = () => layer.removeAttribute('data-webgl-snow');
  let gl;
  try {
    gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false });
  } catch {
    fallback();
  }
  if (!gl) return { start() {}, stop() {}, dispose() {} };

  const windField = `
    float hash(vec2 p) {
      p = fract(p * vec2(0.1031, 0.11369));
      p += dot(p, p.yx + 19.19);
      return fract(p.x * p.y);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), u.x), u.y);
    }

    vec2 windEdges(vec2 uv, float progress, float time) {
      float y = uv.y + time * 0.12;
      float broad = (noise(vec2(y * 4.8, time * 0.8)) - 0.5) * 0.37;
      float curls = (noise(vec2(y * 16.0 + broad, time * 1.5 + 7.0)) - 0.5) * 0.22;
      float streamers = (noise(vec2(y * 33.0, time * 2.1 + 12.0)) - 0.5) * 0.085;
      float tilt = (uv.y - 0.5) * 0.13;
      float front = mix(-0.49, 1.63, smoothstep(0.0, 0.39, progress)) + broad + curls + streamers + tilt;
      float rear = mix(-0.56, 1.55, smoothstep(0.57, 1.0, progress)) + broad * 0.62 - curls + tilt * 0.48;
      return vec2(front - uv.x, uv.x - rear);
    }

    float lifetime(float progress) {
      return smoothstep(0.0, 0.055, progress) * (1.0 - smoothstep(0.95, 1.0, progress));
    }`;

  const flakeVertex = `
    attribute vec2 a_position;
    attribute vec4 a_flake;
    attribute vec3 a_shape;
    uniform vec2 u_bounds;
    uniform float u_scale;
    uniform float u_pointLimit;
    uniform float u_storm;
    uniform float u_elapsed;
    uniform float u_progress;
    varying mediump vec4 v_flake;
    varying mediump vec3 v_shape;
    varying mediump float v_cloud;

    ${windField}

    void main() {
      vec2 uv = a_position / u_bounds;
      gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
      gl_PointSize = clamp(a_flake.x * u_scale, 1.0, u_pointLimit);
      v_flake = a_flake;
      v_shape = a_shape;
      v_cloud = 1.0;
      if (u_storm > 0.5) {
        vec2 edges = windEdges(vec2(uv.x, 1.0 - uv.y), u_progress, u_elapsed);
        float advance = mix(0.05, 0.17, a_shape.z);
        v_cloud = smoothstep(-advance, 0.055, edges.x) * smoothstep(-0.12, 0.045, edges.y) * lifetime(u_progress);
        if (v_cloud < 0.002) gl_Position = vec4(3.0, 3.0, 0.0, 1.0);
      }
    }`;

  const flakeFragment = `
    precision mediump float;
    uniform sampler2D u_atlas;
    varying mediump vec4 v_flake;
    varying mediump vec3 v_shape;
    varying mediump float v_cloud;

    void main() {
      vec2 p = gl_PointCoord - 0.5;
      p = vec2(p.x * 0.97 + p.y * 0.24, -p.x * 0.24 + p.y * 0.97);
      p.x /= v_shape.y;
      float c = cos(v_flake.y);
      float s = sin(v_flake.y);
      p = mat2(c, -s, s, c) * p;
      p.y /= v_shape.x;
      p += 0.5;
      if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
      float crystal = texture2D(u_atlas, vec2((v_flake.w + p.x) / 8.0, p.y)).a;
      float alpha = crystal * v_flake.z * v_cloud;
      vec3 color = mix(vec3(0.65, 0.84, 0.96), vec3(1.0, 0.99, 0.96), v_shape.z);
      gl_FragColor = vec4(color * alpha, alpha);
    }`;

  const windVertex = `
    attribute vec2 a_corner;
    varying mediump vec2 v_uv;
    void main() {
      v_uv = (a_corner + 1.0) * 0.5;
      gl_Position = vec4(a_corner, 0.0, 1.0);
    }`;

  const windFragment = `
    precision mediump float;
    uniform float u_elapsed;
    uniform float u_progress;
    uniform float u_aspect;
    varying mediump vec2 v_uv;

    ${windField}

    void main() {
      vec2 uv = v_uv;
      vec2 edges = windEdges(uv, u_progress, u_elapsed);
      float horizontalScale = clamp(u_aspect / 1.6, 0.65, 3.5);
      vec2 flow = vec2((uv.x - u_elapsed * 0.58) * horizontalScale, uv.y + uv.x * 0.18 * u_aspect);
      float edgeGrain = (noise(flow * vec2(34.0, 52.0)) - 0.5) * 0.072;
      float front = smoothstep(-0.105, 0.085, edges.x + edgeGrain);
      float rear = smoothstep(-0.075, 0.12, edges.y + edgeGrain * 0.7);
      float envelope = front * rear * lifetime(u_progress);
      if (envelope < 0.003) discard;
      float sheet = noise(flow * vec2(3.2, 9.0));
      float threads = noise(flow * vec2(6.7, 29.0) + vec2(sheet * 1.45, sheet * 0.55));
      float floorMist = 1.0 - smoothstep(0.0, 0.43, uv.y);
      float mist = smoothstep(0.16, 0.87, sheet * 0.67 + threads * 0.33 + floorMist * 0.18);
      float violetLight = smoothstep(0.15, 0.9, uv.x) * (1.0 - floorMist) * 0.11;
      vec3 color = mix(vec3(0.25, 0.40, 0.54), vec3(0.88, 0.95, 0.99), mist + violetLight);
      float core = smoothstep(0.045, 0.15, min(edges.x, edges.y));
      float alpha = envelope * mix(0.64 + mist * 0.29, 1.0, core);
      gl_FragColor = vec4(color * alpha, alpha);
    }`;

  let pipeline;
  let particles = [];
  let vertices = new Float32Array(0);
  let width = 0;
  let height = 0;
  let scale = 1;
  let needsResize = true;
  let running = false;
  let inView = true;
  let available = true;
  let frame = 0;
  let lastTime = 0;
  let elapsed = 0;
  let stormStart = 0;

  function shader(type, source) {
    const handle = gl.createShader(type);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (gl.getShaderParameter(handle, gl.COMPILE_STATUS)) return handle;
    const message = gl.getShaderInfoLog(handle);
    gl.deleteShader(handle);
    throw new Error(message);
  }

  function program(vertex, fragment) {
    const vertexShader = shader(gl.VERTEX_SHADER, vertex);
    const fragmentShader = shader(gl.FRAGMENT_SHADER, fragment);
    const handle = gl.createProgram();
    gl.attachShader(handle, vertexShader);
    gl.attachShader(handle, fragmentShader);
    gl.linkProgram(handle);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (gl.getProgramParameter(handle, gl.LINK_STATUS)) return handle;
    const message = gl.getProgramInfoLog(handle);
    gl.deleteProgram(handle);
    throw new Error(message);
  }

  function makeAtlas() {
    const atlas = document.createElement('canvas');
    const tileSize = 128;
    atlas.width = tileSize * 8;
    atlas.height = tileSize;
    const brush = atlas.getContext('2d');
    const branches = [[.38, .56, .73], [.42, .61, .79], [.33, .52, .69, .82], [.40, .65]];

    for (let tile = 0; tile < branches.length; tile += 1) {
      brush.save();
      brush.translate(tile * tileSize + 64, 64);
      brush.strokeStyle = '#fff';
      brush.lineCap = 'round';
      brush.lineJoin = 'round';
      const arm = 39 + tile * 1.5;
      for (let side = 0; side < 6; side += 1) {
        brush.save();
        brush.rotate(side * Math.PI / 3);
        brush.lineWidth = 2.3 + tile * .22;
        brush.beginPath();
        brush.moveTo(0, 0);
        brush.lineTo(0, -arm);
        brush.stroke();
        for (const [index, fraction] of branches[tile].entries()) {
          const y = -arm * fraction;
          const length = (13 - index * 2.2) * (1 + tile * .08);
          brush.lineWidth = Math.max(1.65, 2.3 - index * .22);
          brush.beginPath();
          brush.moveTo(-length, y - length * .64);
          brush.lineTo(0, y);
          brush.lineTo(length, y - length * .64);
          brush.stroke();
          if (index === 0 && tile !== 3) {
            brush.lineWidth = 1.2;
            brush.beginPath();
            brush.moveTo(length * .51, y - length * .34);
            brush.lineTo(length * .51, y - length * .97);
            brush.moveTo(-length * .51, y - length * .34);
            brush.lineTo(-length * .51, y - length * .97);
            brush.stroke();
          }
        }
        brush.restore();
      }
      brush.beginPath();
      for (let side = 0; side < 6; side += 1) {
        const angle = side * Math.PI / 3;
        brush.lineTo(Math.cos(angle) * 8, Math.sin(angle) * 8);
      }
      brush.closePath();
      brush.lineWidth = 1.5;
      brush.stroke();
      brush.restore();
    }

    for (let tile = 4; tile < 8; tile += 1) {
      const center = tile * tileSize + 64;
      const radius = tile === 4 ? 29 : tile === 5 ? 41 : tile === 6 ? 34 : 24;
      const gradient = brush.createRadialGradient(center, 64, 0, center, 64, radius);
      gradient.addColorStop(0, tile === 5 ? '#ffffffa8' : '#fff');
      gradient.addColorStop(tile === 4 ? .35 : .22, tile === 6 ? '#ffffffdc' : '#ffffffa8');
      gradient.addColorStop(.7, '#ffffff36');
      gradient.addColorStop(1, '#ffffff00');
      brush.fillStyle = gradient;
      brush.fillRect(tile * tileSize, 0, tileSize, tileSize);
    }

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  }

  function initialize() {
    const flake = program(flakeVertex, flakeFragment);
    const storms = storm ? program(windVertex, windFragment) : null;
    const quad = storms ? gl.createBuffer() : null;
    if (quad) {
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    }
    pipeline = {
      flake, storms, quad, texture: makeAtlas(), stream: gl.createBuffer(),
      position: gl.getAttribLocation(flake, 'a_position'),
      sprite: gl.getAttribLocation(flake, 'a_flake'),
      shape: gl.getAttribLocation(flake, 'a_shape'),
      bounds: gl.getUniformLocation(flake, 'u_bounds'),
      pixelScale: gl.getUniformLocation(flake, 'u_scale'),
      pointLimit: gl.getUniformLocation(flake, 'u_pointLimit'),
      atlas: gl.getUniformLocation(flake, 'u_atlas'),
      isStorm: gl.getUniformLocation(flake, 'u_storm'),
      flakeTime: gl.getUniformLocation(flake, 'u_elapsed'),
      flakeProgress: gl.getUniformLocation(flake, 'u_progress'),
      windCorner: storms ? gl.getAttribLocation(storms, 'a_corner') : -1,
      windTime: storms ? gl.getUniformLocation(storms, 'u_elapsed') : null,
      windProgress: storms ? gl.getUniformLocation(storms, 'u_progress') : null,
      windAspect: storms ? gl.getUniformLocation(storms, 'u_aspect') : null,
      maxPoint: gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1],
    };
    gl.clearColor(0, 0, 0, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  function newFlake() {
    const random = Math.random;
    const depth = random() ** 1.7;
    const variety = random();
    const sharp = depth > .62 && variety > (storm ? .55 : .65);
    const outOfFocus = depth > .76 && variety < .27;
    const size = sharp ? 11 + depth * 24 + random() * 8
      : outOfFocus ? 17 + depth * 14 + random() * 5 : 2.4 + depth * 13 + random() * 4;
    return {
      x: random() * width, y: random() * height, depth,
      size: size * (storm ? 1.22 : 1),
      opacity: ((storm ? .38 : .25) + random() * .28 + depth * .4) * (outOfFocus ? .6 : 1),
      tile: sharp ? Math.floor(random() * 4) : outOfFocus ? 5 : 4 + Math.floor(random() * 4),
      phase: random() * Math.PI * 2,
      spin: (random() - .5) * (storm ? 2.2 : 1.1),
      tumble: .7 + random() * 1.6,
    };
  }

  function resize() {
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    if (!nextWidth || !nextHeight) return false;
    const area = nextWidth * nextHeight;
    scale = Math.min(window.devicePixelRatio || 1, 1.6, Math.sqrt(pixelBudget / area));
    canvas.width = Math.max(1, Math.round(nextWidth * scale));
    canvas.height = Math.max(1, Math.round(nextHeight * scale));
    if (width && height) {
      for (const flake of particles) {
        flake.x *= nextWidth / width;
        flake.y *= nextHeight / height;
      }
    }
    width = nextWidth;
    height = nextHeight;
    const baseCount = Math.min(storm ? 1460 : 680, Math.max(storm ? 130 : 90, Math.round(area / (storm ? 480 : 1270))));
    const count = Math.round(baseCount * density);
    if (particles.length > count) particles.length = count;
    while (particles.length < count) particles.push(newFlake());
    vertices = new Float32Array(count * 9);
    gl.viewport(0, 0, canvas.width, canvas.height);
    return true;
  }

  function move(delta) {
    const gust = storm ? .7 + Math.sin(elapsed * 2.7) * .28 : 0;
    let offset = 0;
    for (const flake of particles) {
      const { depth, phase, size } = flake;
      const swirl = Math.sin(elapsed * 1.27 + phase + flake.y * .017);
      const eddy = Math.cos(elapsed * 1.11 + phase + flake.x * .012);
      const drift = storm ? 158 + depth * 300 + gust * 136 + swirl * 65 : 9 + depth * 21 + swirl * (8 + depth * 15);
      const fall = storm ? 42 + depth * 110 + eddy * 37 : 12 + depth * 43 + eddy * (4 + depth * 7);
      flake.x += drift * delta;
      flake.y += fall * delta;
      const margin = size * .72;
      if (flake.x > width + margin) flake.x = -margin;
      else if (flake.x < -margin) flake.x = width + margin;
      if (flake.y > height + margin) flake.y = -margin;
      else if (flake.y < -margin) flake.y = height + margin;
      const edge = Math.min(flake.x, width - flake.x, flake.y, height - flake.y);
      const edgeFade = Math.max(0, Math.min(1, edge / margin));
      vertices[offset++] = flake.x;
      vertices[offset++] = flake.y;
      vertices[offset++] = size;
      vertices[offset++] = (phase + flake.spin * elapsed) % (Math.PI * 2);
      vertices[offset++] = Math.min(.95, flake.opacity * (.83 + eddy * .17)) * edgeFade;
      vertices[offset++] = flake.tile;
      vertices[offset++] = .42 + Math.abs(Math.sin(elapsed * flake.tumble + phase)) * .58;
      vertices[offset++] = storm ? 1.17 + depth * .28 : 1;
      vertices[offset++] = depth;
    }
  }

  function draw(delta) {
    const p = pipeline;
    const progress = storm ? Math.min(1, elapsed * 1000 / duration) : 0;
    move(delta);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (storm) {
      gl.disable(gl.BLEND);
      gl.useProgram(p.storms);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.quad);
      gl.enableVertexAttribArray(p.windCorner);
      gl.vertexAttribPointer(p.windCorner, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1f(p.windTime, elapsed);
      gl.uniform1f(p.windProgress, progress);
      gl.uniform1f(p.windAspect, width / height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(p.windCorner);
    }
    gl.enable(gl.BLEND);
    gl.useProgram(p.flake);
    gl.bindBuffer(gl.ARRAY_BUFFER, p.stream);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    for (const [location, size, offset] of [[p.position, 2, 0], [p.sprite, 4, 8], [p.shape, 3, 24]]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 36, offset);
    }
    gl.uniform2f(p.bounds, width, height);
    gl.uniform1f(p.pixelScale, scale);
    gl.uniform1f(p.pointLimit, p.maxPoint);
    gl.uniform1f(p.isStorm, storm ? 1 : 0);
    gl.uniform1f(p.flakeTime, elapsed);
    gl.uniform1f(p.flakeProgress, progress);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, p.texture);
    gl.uniform1i(p.atlas, 0);
    gl.drawArrays(gl.POINTS, 0, particles.length);
  }

  function shouldDraw() {
    return running && available && inView && document.visibilityState === 'visible';
  }

  function paint(now) {
    frame = 0;
    if (!shouldDraw()) return;
    try {
      if (!pipeline) initialize();
      if (needsResize) {
        if (!resize()) return;
        needsResize = false;
      }
      const delta = lastTime ? Math.min((now - lastTime) * .001, .045) : 0;
      lastTime = now;
      elapsed = storm ? Math.max(0, (now - stormStart) / 1000) : elapsed + delta;
      draw(delta);
      if (!layer.hasAttribute('data-webgl-snow')) layer.setAttribute('data-webgl-snow', '');
      schedule();
    } catch (error) {
      fallback();
      available = false;
      console.warn('Winter snow is using its CSS fallback.', error);
    }
  }

  function schedule() {
    if (shouldDraw()) {
      if (!frame) frame = requestAnimationFrame(paint);
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
    }
  }

  const resizeObserver = new ResizeObserver(() => {
    needsResize = true;
    schedule();
  });
  resizeObserver.observe(canvas);
  const intersectionObserver = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    schedule();
  });
  intersectionObserver.observe(canvas);
  document.addEventListener('visibilitychange', schedule);

  function loseContext(event) {
    event.preventDefault();
    available = false;
    pipeline = null;
    fallback();
    schedule();
  }

  function restoreContext() {
    available = true;
    needsResize = true;
    schedule();
  }

  canvas.addEventListener('webglcontextlost', loseContext);
  canvas.addEventListener('webglcontextrestored', restoreContext);

  return {
    start(startedAt = performance.now()) {
      if (running) return;
      running = true;
      needsResize = true;
      if (storm) stormStart = startedAt;
      schedule();
    },
    stop() {
      running = false;
      schedule();
      if (storm) fallback();
    },
    dispose() {
      running = false;
      available = false;
      schedule();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      canvas.removeEventListener('webglcontextlost', loseContext);
      canvas.removeEventListener('webglcontextrestored', restoreContext);
      if (pipeline) {
        gl.deleteProgram(pipeline.flake);
        gl.deleteProgram(pipeline.storms);
        gl.deleteBuffer(pipeline.quad);
        gl.deleteBuffer(pipeline.stream);
        gl.deleteTexture(pipeline.texture);
        pipeline = null;
      }
      fallback();
    },
  };
}

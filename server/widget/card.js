// The card's script: the MCP Apps bridge (JSON-RPC over postMessage) and a moving figure over the game’s prerendered office.
(() => {
  const DATA = JSON.parse(document.getElementById('data').textContent);
  const $ = id => document.getElementById(id);
  const canvasOf = id => /** @type {HTMLCanvasElement} */ (document.getElementById(id));
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ---- words ----
  let locale = navigator.language;
  let lang = /^it/i.test(locale) ? 'it' : 'en';
  let zone;
  const words = () => DATA.words[lang];
  /** A string of the game by its key, with its {fields} filled. */
  const say = (key, fields = {}) => words().ui[key].replace(/\{(\w+)\}/g, (_, field) => fields[field] ?? '');
  const newsLine = ({ kind, name, minutes, count, title }) =>
    say(kind, { name, count, title: words().titles[title], time: say(minutes === 1 ? 'minute' : 'minutes', { n: minutes }) });

  // ---- isometric pixels ----
  const ART = 2; // CSS pixels per art pixel
  const CLOSE = 20; // art pixels per metre around the agent
  const [vx, vy, vz] = DATA.view;
  const flat = Math.hypot(vx, vz), far = Math.hypot(vx, vy, vz);
  const RIGHT = [vz / flat, 0, -vx / flat];
  const UP = [-vx * vy / (far * flat), flat / far, -vz * vy / (far * flat)];
  const TOWARDS = [vx / far, vy / far, vz / far];
  const dot = (axis, x, y, z) => axis[0] * x + axis[1] * y + axis[2] * z;

  const shades = new Map();
  /** A face colour in three bands, the darker ones leaning to blue like the game's shadows. */
  function shade(hex, light) {
    const key = hex + light;
    if (!shades.has(key)) {
      const n = parseInt(hex.slice(1), 16);
      const channel = (shift, keep) => Math.min(255, Math.round((n >> shift & 255) * (light < 1 ? 1 - (1 - light) * keep : light)));
      shades.set(key, '#' + [channel(16, 1.2), channel(8, 0.95), channel(0, 0.6)].map(c => c.toString(16).padStart(2, '0')).join(''));
    }
    return shades.get(key);
  }

  /** Scanline fill on whole art pixels: canvas paths would blur the edges. */
  function fill(ctx, points, colour) {
    ctx.fillStyle = colour;
    let top = Infinity, bottom = -Infinity;
    for (const [, y] of points) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
    for (let y = Math.max(0, Math.round(top)); y < Math.min(ctx.canvas.height, Math.round(bottom)); y++) {
      let left = Infinity, right = -Infinity;
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
        if ((ay <= y + 0.5) === (by <= y + 0.5)) continue;
        const x = ax + (bx - ax) * (y + 0.5 - ay) / (by - ay);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
      if (right > left) ctx.fillRect(Math.round(left), y, Math.max(1, Math.round(right) - Math.round(left)), 1);
    }
  }

  /**
   * One box [x, y, z, w, h, d, colour]: the camera sees its top, its +z face and its -x face.
   * @param {any} ctx @param {(x: number, y: number, z: number) => number[]} at @param {any[]} box
   */
  function drawBox(ctx, at, [x, y, z, w, h, d, colour]) {
    const x0 = x - w / 2, x1 = x + w / 2, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    fill(ctx, [at(x0, y, z0), at(x0, y, z1), at(x0, y1, z1), at(x0, y1, z0)], shade(colour, 0.66));
    fill(ctx, [at(x0, y, z1), at(x1, y, z1), at(x1, y1, z1), at(x0, y1, z1)], shade(colour, 0.84));
    fill(ctx, [at(x0, y1, z0), at(x1, y1, z0), at(x1, y1, z1), at(x0, y1, z1)], shade(colour, 1.04));
  }

  const CHANNEL_SHIFTS = [16, 8, 0];
  const linearChannel = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  const displayChannel = value => Math.min(255, Math.round(255 *
    (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)));

  /** Lambert shading in the light of the captured office, without another scene or WebGL context. */
  function daylightColour({ axis, sun, sky, ground }, normal, length, channels, emission) {
    const sunlight = Math.max(0, dot(axis, ...normal) / length);
    const skyShare = 0.5 + 0.5 * normal[1] / length;
    return channels.reduce((rgb, value, i) => {
      const irradiance = sunlight * sun[i] + skyShare * sky[i] + (1 - skyShare) * ground[i];
      return rgb << 8 | displayChannel(value * irradiance + (emission?.[i] ?? 0));
    }, 0);
  }

  const scratch = document.createElement('canvas');
  /**
   * Draws the game's figure from its triangles, turned in quarter steps like the boxes around it.
   * A depth test of its own keeps thin parts, the eyes, on top of the head they lie on.
   */
  function drawFigure(ctx, at, parts, { x, z, heading = 0, lift = 0 }, size, daylight = null) {
    const turn = Math.round(heading / (Math.PI / 2)) & 3;
    const triangles = [];
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const { colour, isFlat, emission, points, faces } of parts) {
      const packed = parseInt(colour.slice(1), 16);
      const channels = daylight && !isFlat ? CHANNEL_SHIFTS.map(shift => linearChannel((packed >> shift & 255) / 255)) : null;
      const placed = [];
      for (let i = 0; i < points.length; i += 3) {
        const [bx, y, bz] = points.slice(i, i + 3);
        const [rx, rz] = turn === 0 ? [bx, bz] : turn === 1 ? [bz, -bx] : turn === 2 ? [-bx, -bz] : [-bz, bx];
        const world = [x + rx * size, y * size + lift, z + rz * size];
        const [u, v] = at(...world);
        placed.push({ world, u, v, near: dot(TOWARDS, ...world) });
        left = Math.min(left, u);
        right = Math.max(right, u);
        top = Math.min(top, v);
        bottom = Math.max(bottom, v);
      }
      for (let i = 0; i < faces.length; i += 3) {
        const corners = faces.slice(i, i + 3).map(index => placed[index]);
        const [a, b, c] = corners.map(corner => corner.world);
        const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
        if (dot(TOWARDS, ...n) <= 0) continue;
        const length = Math.hypot(...n);
        const band = n[1] > 0.6 * length ? 1.04 : n[2] > -n[0] ? 0.84 : 0.66;
        const rgb = channels ? daylightColour(daylight, n, length, channels, emission)
          : isFlat ? packed : parseInt(shade(colour, band).slice(1), 16);
        triangles.push({ corners, rgb });
      }
    }
    if (!triangles.length) return;
    left = Math.floor(left);
    top = Math.floor(top);
    const width = Math.ceil(right) - left, height = Math.ceil(bottom) - top;
    scratch.width = width;
    scratch.height = height;
    const pen = scratch.getContext('2d'), image = pen.createImageData(width, height);
    const depths = new Float32Array(width * height).fill(-Infinity);
    for (const { corners: [a, b, c], rgb } of triangles) {
      const area = (b.u - a.u) * (c.v - a.v) - (c.u - a.u) * (b.v - a.v);
      if (!area) continue;
      const fromX = Math.floor(Math.min(a.u, b.u, c.u)), toX = Math.ceil(Math.max(a.u, b.u, c.u));
      const fromY = Math.floor(Math.min(a.v, b.v, c.v)), toY = Math.ceil(Math.max(a.v, b.v, c.v));
      for (let py = fromY; py < toY; py++) {
        for (let px = fromX; px < toX; px++) {
          const u = px + 0.5, v = py + 0.5;
          const wb = ((u - a.u) * (c.v - a.v) - (c.u - a.u) * (v - a.v)) / area;
          const wc = ((b.u - a.u) * (v - a.v) - (u - a.u) * (b.v - a.v)) / area;
          if (wb < -1e-6 || wc < -1e-6 || wb + wc > 1 + 1e-6) continue;
          const near = a.near + wb * (b.near - a.near) + wc * (c.near - a.near);
          const cell = (py - top) * width + px - left;
          if (near <= depths[cell]) continue;
          depths[cell] = near;
          image.data.set([rgb >> 16, rgb >> 8 & 255, rgb & 255, 255], cell * 4);
        }
      }
    }
    pen.putImageData(image, 0, 0);
    ctx.drawImage(scratch, left, top);
  }

  /** A projector that keeps the given point at the middle of the canvas. */
  function projector(ctx, { x, y = 0, z }, scale) {
    const du = Math.round(dot(RIGHT, x, y, z) * scale - ctx.canvas.width / 2);
    const dv = Math.round(-dot(UP, x, y, z) * scale - ctx.canvas.height / 2);
    return (px, py, pz) => [dot(RIGHT, px, py, pz) * scale - du, -dot(UP, px, py, pz) * scale - dv];
  }

  // ---- the map ----
  const map = canvasOf('map'), stage = $('stage');
  const office = /** @type {HTMLImageElement} */ ($('office'));
  const picture = DATA.office;
  let view = null, agent = null, isWhole = false, camera = wholeView(), frame = 0, isWalking = false;

  function wholeView() {
    if (!picture) return { x: 0, y: 0, z: 0, scale: CLOSE };
    const [x, y, z] = picture.target;
    return { x, y, z, scale: picture.density * Math.min(map.width / picture.width, map.height / picture.height) };
  }
  // Aimed above the agent's feet, so that its arrow and its thought fit over it.
  const closeView = () => (agent ? { x: agent.x, y: 1.6, z: agent.z, scale: CLOSE } : wholeView());
  const targetView = () => (isWhole ? wholeView() : closeView());

  function draw() {
    const ctx = map.getContext('2d');
    ctx.clearRect(0, 0, map.width, map.height);
    const at = projector(ctx, camera, camera.scale);
    if (picture && office.complete && office.naturalWidth) {
      const [u, v] = at(0, 0, 0);
      const ratio = camera.scale / picture.density;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(office, Math.round(u - picture.origin[0] * ratio), Math.round(v - picture.origin[1] * ratio),
        picture.width * ratio, picture.height * ratio);
    }
    if (agent) {
      const seated = agent.isSeated && view.seated;
      const parts = seated ? view.figure.map((part, i) => seated.parts[i] ?? part) : view.figure;
      drawFigure(ctx, at, parts, seated ? { ...agent, lift: (agent.lift ?? 0) + seated.lift } : agent, 1, picture?.light);
      marker(ctx, at(agent.x, 2.1 + (agent.lift ?? 0), agent.z));
    }
  }
  office.addEventListener('load', draw);

  /** A small static arrow over the agent: walls and the whole-floor view never hide where it is. */
  function marker(ctx, /** @type {number[]} */ [u, v]) {
    const x = Math.round(u), y = Math.round(v) - 7;
    ctx.fillStyle = '#121010';
    for (let i = 0; i < 6; i++) ctx.fillRect(x - 6 + i, y - 1 + i, 13 - 2 * i, 2);
    ctx.fillStyle = '#fffdf7';
    for (let i = 0; i < 4; i++) ctx.fillRect(x - 4 + i, y + i, 9 - 2 * i, 1);
  }

  function sizeCanvas() {
    const width = Math.max(1, Math.round(stage.clientWidth / ART)), height = Math.max(1, Math.round(stage.clientHeight / ART));
    if (width === map.width && height === map.height) return;
    map.width = width;
    map.height = height;
    camera = targetView();
    draw();
    placeThought();
  }

  function placeThought() {
    const bubble = $('thought');
    if (bubble.hidden || !agent) return;
    const [u, v] = projector(map.getContext('2d'), camera, camera.scale)(agent.x, 2.1, agent.z);
    const half = bubble.offsetWidth / 2 + 8;
    bubble.style.left = Math.max(half, Math.min(stage.clientWidth - half, u * ART)) + 'px';
    bubble.style.top = Math.max(bubble.offsetHeight + 8, v * ART - 24) + 'px';
  }

  function think() {
    const line = !isWhole && !isWalking && words().thoughts[view.status];
    $('thought').hidden = !line;
    if (!line) return;
    $('thought').textContent = line;
    placeThought();
  }

  function animate(duration, step, done) {
    cancelAnimationFrame(frame);
    const from = performance.now();
    const tick = () => {
      const t = duration ? Math.min(1, (performance.now() - from) / duration) : 1;
      step(t);
      draw();
      if (t < 1) frame = requestAnimationFrame(tick);
      else done?.();
    };
    tick();
  }

  /** Where the walk ends: seated agents face their desk, which the map puts towards +z of the seat. */
  function arrived() {
    const end = view.route.at(-1);
    return { x: end.x, z: end.z, lift: 0, isSeated: view.isSeated, heading: view.isSeated ? 0 : agent?.heading ?? -Math.PI / 2 };
  }

  /** The agent walks its route once, as it did on the map, then stands or sits and says what it has in mind. */
  function walkRoute() {
    const route = view.route;
    const arrive = () => {
      isWalking = false;
      agent = arrived();
      camera = targetView();
      draw();
      think();
    };
    // A hop between floors has no walk to show.
    const legs = route.slice(1).map((b, i) => ({ a: route[i], b, size: Math.hypot(b.x - route[i].x, b.z - route[i].z) })).filter(leg => !leg.b.warp);
    const length = legs.reduce((sum, leg) => sum + leg.size, 0);
    if (still.matches || !length) return arrive();
    $('thought').hidden = true;
    isWalking = true;
    // Never longer than the card is worth waiting for.
    animate(Math.min(2400, length / 2.8 * 1000), t => {
      let left = t * length;
      const { a, b, size } = legs.find(leg => (left -= leg.size) <= 0) ?? legs.at(-1);
      const share = size ? 1 + Math.min(0, left) / size : 1;
      agent = { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share, heading: Math.atan2(b.x - a.x, b.z - a.z), lift: Math.floor(t * length * 4) % 2 ? 0.06 : 0 };
      camera = targetView();
    }, arrive);
  }

  $('zoom').addEventListener('click', () => {
    isWhole = !isWhole;
    $('zoom').textContent = say(isWhole ? 'near' : 'whole');
    isWalking = false;
    agent = arrived();
    const from = camera, to = targetView();
    $('thought').hidden = true;
    animate(still.matches ? 0 : 320, t => {
      const k = 1 - (1 - t) ** 3;
      camera = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k, scale: from.scale + (to.scale - from.scale) * k };
    }, think);
  });

  // ---- the drop ----
  /** One layer of the prize: the three lie on each other, so that the box can open around the item. */
  function layer(id) {
    const canvas = canvasOf(id);
    canvas.width = canvas.height = 36;
    return canvas.getContext('2d');
  }
  function drawBoxes(id, boxes) {
    const ctx = layer(id), at = projector(ctx, { x: 0, y: 0.4, z: 0 }, 21);
    for (const box of boxes) drawBox(ctx, at, box);
  }
  function drawPrize() {
    const { figure, round } = view.drop;
    // A sealed box banded in the round's colour; a Buzz prize is a stack of coins.
    const band = words().rounds[round].color;
    drawBoxes('crate', [[0, 0, 0, 1, 0.62, 1, '#dda05e'], [0, 0, 0, 0.24, 0.63, 1.04, band]]);
    drawBoxes('lid', [[0, 0.62, 0, 1.08, 0.18, 1.08, '#c4874a'], [0, 0.64, 0, 0.26, 0.19, 1.1, band]]);
    if (!figure) return drawBoxes('prize', [0, 1, 2].map(i => [0, i * 0.22, 0, 0.8, 0.18, 0.8, '#efc663']));
    const ctx = layer('prize');
    drawFigure(ctx, projector(ctx, { x: 0, y: 0.8, z: 0 }, 19), figure, { x: 0, z: 0 }, 1);
  }

  let isOpened = false;
  function showDrop() {
    const { itemId, buzz, round } = view.drop;
    const roundName = words().rounds[round].label;
    $('drop-title').textContent = !isOpened ? say('closed', { round: roundName }) : itemId ? words().items[itemId] : say('buzzPrize', { n: buzz });
    $('drop-note').textContent = !isOpened ? say('open') : itemId ? say('worn') : say('closed', { round: roundName });
    $('drop-lore').textContent = isOpened && itemId ? words().lore[itemId] : '';
    $('drop').classList.toggle('is-open', isOpened);
    $('drop').setAttribute('aria-disabled', String(isOpened));
    drawPrize();
  }
  $('drop').addEventListener('click', () => {
    if (isOpened) return;
    isOpened = true;
    showDrop();
  });

  // ---- the card ----
  /** isNew: a result just arrived; false only words it again, leaving the walk and the drop as they are. */
  function render(result, isNew = true) {
    const next = result._meta?.['bit4i/view'];
    $('card').setAttribute('aria-busy', 'false');
    if (result.isError) {
      let reason;
      try { reason = JSON.parse(result.content[0].text).reason; } catch { reason = result.content?.[0]?.text; }
      $('problem').textContent = reason || say('failed');
      $('problem').hidden = false;
    }
    if (!next) {
      stage.hidden = !!result.isError;
      if (!result.isError) { sizeCanvas(); camera = wholeView(); draw(); }
      return;
    }
    view = next;
    if (isNew) isOpened = false;
    sizeCanvas();
    $('who').hidden = false;
    $('name').textContent = view.name || 'bit-4i';
    $('status').textContent = words().status[view.status] ?? say('away');
    const unit = document.createElement('span');
    unit.textContent = ' Buzz';
    $('buzz').replaceChildren(new Intl.NumberFormat(locale).format(view.buzz), unit);
    map.setAttribute('aria-label', view.status && view.name ? say('mapOf', { name: view.name }) : say('map'));

    $('zoom').hidden = !view.route.length;
    $('zoom').textContent = say(isWhole ? 'near' : 'whole');
    if (isNew) {
      cancelAnimationFrame(frame);
      isWalking = false;
      agent = null;
      if (view.route.length) walkRoute();
      else {
        $('thought').hidden = true;
        camera = wholeView();
        draw();
      }
    } else if (view.route.length) think();

    $('news').hidden = !view.rows;
    if (view.rows) {
      $('news-title').textContent = say(view.rows.length ? 'news' : 'quiet');
      const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: zone });
      $('rows').replaceChildren(...view.rows.map(row => {
        const item = document.createElement('li'), line = document.createElement('span'), time = document.createElement('time');
        line.textContent = newsLine(row);
        time.dateTime = new Date(row.at).toISOString();
        time.textContent = clock.format(row.at);
        item.append(line, time);
        return item;
      }));
      $('more').hidden = !view.more;
      if (view.more) $('more').textContent = say('more', { n: view.more });
    }
    $('drop').hidden = !view.drop;
    if (view.drop) showDrop();
    $('link').hidden = !view.link;
    $('link').textContent = say('link');
  }

  // ---- the bridge ----
  const host = window.parent;
  const waiting = new Map();
  let lastId = 0, canOpenLinks = false, lastResult;
  const send = message => host.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const request = (method, params) => new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    send({ id: lastId, method, params });
  });

  function applyContext(context = {}) {
    if (context.theme) document.documentElement.dataset.theme = context.theme;
    if (context.timeZone) zone = context.timeZone;
    for (const [name, value] of Object.entries(context.styles?.variables ?? {})) {
      if (value) document.documentElement.style.setProperty(name, value);
    }
    if (context.safeAreaInsets) {
      const { top, right, bottom, left } = context.safeAreaInsets;
      $('card').style.padding = [top, right, bottom, left].map(inset => 12 + (inset || 0) + 'px').join(' ');
    }
    if (context.locale) {
      locale = context.locale;
      lang = /^it/i.test(locale) ? 'it' : 'en';
      document.documentElement.lang = lang;
    }
    if (lastResult && (context.locale || context.timeZone)) render(lastResult, false);
  }

  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.jsonrpc !== '2.0') return;
    if (!data.method) {
      const answer = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) answer?.reject(new Error(data.error.message));
      else answer?.resolve(data.result);
    } else if (data.method === 'ui/notifications/tool-result') render(lastResult = data.params);
    else if (data.method === 'ui/notifications/host-context-changed') applyContext(data.params);
    // Teardown and ping expect an answer.
    else if (data.id !== undefined) send({ id: data.id, result: {} });
  });

  $('link').addEventListener('click', async () => {
    // Where the host cannot open links, or the person says no, the address stays on screen to be copied.
    try {
      if (!canOpenLinks) throw new Error('links are not supported');
      const answer = await request('ui/open-link', { url: view.link });
      if (answer?.isError) throw new Error('link not opened');
    } catch {
      $('address').textContent = view.link;
      $('address').hidden = false;
    }
  });

  new ResizeObserver(() => {
    sizeCanvas();
    send({ method: 'ui/notifications/size-changed', params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) } });
  }).observe(document.body);

  request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'bit-4i', version: '1' }, appCapabilities: { availableDisplayModes: ['inline'] } })
    .then(answer => {
      canOpenLinks = !!answer.hostCapabilities?.openLinks;
      applyContext(answer.hostContext);
      send({ method: 'ui/notifications/initialized' });
    })
    .catch(error => console.error('bit-4i card could not start', error));
})();

// Arcanum is written in Blood (../src). This file only gives it a browser: graphics, page, sound, storage and hands.
const $ = (id) => document.getElementById(id)
const canvas = $('stage'), query = new URLSearchParams(location.search)
const scans = { 1: 'rws', 2: 'marseille', 3: 'sola', 4: 'visconti' }
const coarse = matchMedia('(pointer: coarse)').matches
let small = coarse && Math.min(screen.width, screen.height) < 600
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let e, app, gl, module, scale = 1, alive = false

// ---- Memory ----
const text = new TextDecoder(), bytes = new TextEncoder()
const str = (p, n) => text.decode(new Uint8Array(e.memory.buffer, p >>> 0, n))
const f32 = (p, n) => new Float32Array(e.memory.buffer, p >>> 0, n)
function lend(strings, run) {
  const held = strings.map((s) => { const b = bytes.encode(s), p = b.length ? e.blood_alloc(b.length, 16) >>> 0 : 0; if (p) new Uint8Array(e.memory.buffer, p, b.length).set(b); return [p, b.length] })
  try { run(...held.flat()) } finally { for (const [p, n] of held) if (p) e.blood_free(p, n) }
}
const tell = (kind, key = '', value = '') => lend([key, value], (...a) => e.ar_tell(app, kind, ...a))

// ---- Graphics ----
let programs, targets, meshes, now, cards, instances, room = 0
function startGraphics() {
  gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' })
  if (!gl) return false
  if (!gl.getExtension('EXT_color_buffer_float')) gl.getExtension('EXT_color_buffer_half_float')
  programs = {}; targets = {}; meshes = {}; cards = null; now = null; room = 0
  instances = gl.createBuffer()
  return true
}
function compile(type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src); gl.compileShader(s)
  return s
}
function link(p) {
  if (p.uniforms) return
  if (!gl.getProgramParameter(p.gl, gl.LINK_STATUS) && !gl.isContextLost()) throw Error('shader: ' + gl.getProgramInfoLog(p.gl) + gl.getShaderInfoLog(p.v) + gl.getShaderInfoLog(p.f))
  p.uniforms = {}
  gl.useProgram(p.gl)
  let unit = 0
  for (let i = 0; i < gl.getProgramParameter(p.gl, gl.ACTIVE_UNIFORMS); i++) {
    const u = gl.getActiveUniform(p.gl, i), at = gl.getUniformLocation(p.gl, u.name), name = u.name.replace('[0]', '')
    const sampler = u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_2D_ARRAY
    if (sampler) gl.uniform1i(at, unit)
    p.uniforms[name] = { at, type: u.type, unit: sampler ? unit++ : -1 }
  }
}
const tex = (kind, w, h, format, filter) => {
  const t = gl.createTexture()
  gl.bindTexture(kind, t)
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(kind, k, gl.CLAMP_TO_EDGE)
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(kind, k, filter)
  if (kind === gl.TEXTURE_2D) gl.texStorage2D(kind, 1, format, w, h)
  return t
}
const graphics = {
  h_program(id, vp, vn, fp, fn) {
    const p = { gl: gl.createProgram(), v: compile(gl.VERTEX_SHADER, str(vp, vn)), f: compile(gl.FRAGMENT_SHADER, str(fp, fn)) }
    gl.attachShader(p.gl, p.v); gl.attachShader(p.gl, p.f); gl.linkProgram(p.gl)
    programs[id] = p
  },
  // kind 0: the scene, smoothed, with depth. 1: a shadow map. 2: plain light.
  h_target(id, w, h, kind) {
    const old = targets[id]
    if (old) { if (old.w === w && old.h === h) return; gl.deleteTexture(old.tex); gl.deleteFramebuffer(old.fb); if (old.ms) { gl.deleteFramebuffer(old.ms); gl.deleteRenderbuffer(old.c); gl.deleteRenderbuffer(old.d) } }
    const t = targets[id] = { w, h, fb: gl.createFramebuffer() }
    room = room || gl.TEXTURE0
    gl.activeTexture(gl.TEXTURE0 + 15)
    t.tex = tex(gl.TEXTURE_2D, w, h, kind === 1 ? gl.DEPTH_COMPONENT24 : gl.RGBA16F, kind === 1 ? gl.NEAREST : gl.LINEAR)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, kind === 1 ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0)
    if (kind === 0) {
      const n = Math.min(4, ...[gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.[0] ?? 0])
      t.ms = gl.createFramebuffer(); t.c = gl.createRenderbuffer(); t.d = gl.createRenderbuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms)
      for (const [r, f, at] of [[t.c, gl.RGBA16F, gl.COLOR_ATTACHMENT0], [t.d, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, r)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r)
      }
    }
  },
  h_pass(id, clear) {
    const t = id ? targets[id] : { w: canvas.width, h: canvas.height }
    gl.bindFramebuffer(gl.FRAMEBUFFER, id ? t.ms || t.fb : null)
    gl.viewport(0, 0, t.w, t.h)
    if (clear) { gl.depthMask(true); gl.clearColor(0, 0, 0, 60); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT) }
  },
  h_resolve(id) {
    const t = targets[id]
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb)
    gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  },
  h_use(id) { now = programs[id]; link(now); gl.useProgram(now.gl) },
  h_uniform(np, nn, p, n) {
    const u = now.uniforms[str(np, nn)], v = f32(p, n)
    if (!u) return
    if (u.type === gl.FLOAT) gl.uniform1fv(u.at, v)
    else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, v)
    else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, v)
    else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.at, v)
    else gl.uniformMatrix4fv(u.at, false, v)
  },
  h_texture(np, nn, id) {
    const u = now.uniforms[str(np, nn)]
    if (!u) return
    gl.activeTexture(gl.TEXTURE0 + u.unit)
    if (id >= 100) gl.bindTexture(gl.TEXTURE_2D_ARRAY, cards?.[id - 100] ?? null)
    else gl.bindTexture(gl.TEXTURE_2D, targets[id].tex)
  },
  h_card_textures(w, h, layers) {
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
    gl.activeTexture(gl.TEXTURE0 + 15)
    cards = [0, 1].map(() => {
      const t = tex(gl.TEXTURE_2D_ARRAY, w, h, 0, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(h)) + 1, gl.RGBA8, w, h, layers)
      return t
    })
    cards.w = w; cards.h = h
  },
  h_mesh(id, vp, vn, ip, n) {
    const m = meshes[id] = { vao: gl.createVertexArray(), n }
    gl.bindVertexArray(m.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, f32(vp, vn), gl.STATIC_DRAW)
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16) }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(e.memory.buffer, ip >>> 0, n), gl.STATIC_DRAW)
    gl.bindVertexArray(null)
  },
  h_draw(id, p, n, count, flags) {
    const m = meshes[id], each = n / count
    gl.bindVertexArray(m.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, instances); gl.bufferData(gl.ARRAY_BUFFER, f32(p, n), gl.DYNAMIC_DRAW)
    for (let i = 0; i < 4; i++) {
      if (i * 4 < each) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, each * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1) } else gl.disableVertexAttribArray(2 + i)
    }
    state(flags)
    gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0, count)
    gl.bindVertexArray(null)
  },
  h_full(flags) { gl.bindVertexArray(meshes[2].vao); state(flags); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null) },
}
function state(flags) {
  flags & 1 ? (gl.enable(gl.BLEND), gl.blendFunc(gl.ONE, gl.ONE)) : gl.disable(gl.BLEND)
  flags & 2 ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST)
  gl.depthMask(!!(flags & 4)); gl.depthFunc(gl.LEQUAL)
}

// ---- Painters ----
const painters = [], jobs = new Map()
let job = 0, painted = 0, mipsDue = false
const faces = ['600 1px Cinzel', '1px Federo', '1px "IM Fell English SC"', '700 1px UnifrakturCook']
const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
function letters(s, font, size, most, h) {
  if (!s) return { w: 0, px: null }
  const set = (z) => { pen.font = faces[font].replace('1px', z + 'px'); if ('letterSpacing' in pen) pen.letterSpacing = font === 0 ? z * 0.08 + 'px' : '0px' }
  set(size)
  const wide = pen.measureText(s).width
  if (wide > most) size *= most / wide
  const w = Math.ceil(Math.min(wide, most)) + 8
  pen.canvas.width = w; pen.canvas.height = h
  set(size)
  pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillStyle = '#fff'
  pen.fillText(s, w / 2, h / 2)
  const d = pen.getImageData(0, 0, w, h).data, px = new Uint8Array(w * h)
  for (let i = 0; i < px.length; i++) px[i] = d[i * 4 + 3]
  return { w, px }
}
async function hire() {
  // Some hosts only let a page start workers it holds itself.
  let make = () => new Worker('paint.js')
  try { make().terminate() } catch { const url = URL.createObjectURL(new Blob([await (await fetch('paint.js')).text()], { type: 'text/javascript' })); make = () => new Worker(url) }
  const n = Math.max(1, Math.min(small ? 2 : 4, (navigator.hardwareConcurrency || 4) - 2))
  for (let i = 0; i < n; i++) { const w = make(); w.onmessage = finish; w.postMessage({ module }); painters.push({ w, load: 0 }) }
}
function finish({ data: m }) {
  const j = jobs.get(m.id)
  jobs.delete(m.id)
  if (!j) return
  j.painter.load--
  if (m.error) console.warn(m.error)
  if (!m.error && j.cards === cards && !gl.isContextLost()) {
    gl.activeTexture(gl.TEXTURE0 + 15)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    ;[m.a, m.b].forEach((px, k) => {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, cards[k])
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, j.layer, cards.w, cards.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
    })
    mipsDue = true
    painted++
  }
  e.ar_painted(app, j.layer, m.error ? 0 : 1)
}
function mips() {
  mipsDue = false
  gl.activeTexture(gl.TEXTURE0 + 15)
  for (const t of cards) { gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.generateMipmap(gl.TEXTURE_2D_ARRAY) }
}
function paint(layer, token, card, sp, sn, tp, tn, np, nn) {
  const style = f32(sp, sn).slice(), { w, h } = cards, k = w / 200, letter = Math.round(14 * k), titled = style[8] > 0
  const set = scans[style[0]]
  const m = { id: ++job, card, style, w, h, letter, title: letters(titled ? str(tp, tn) : '', style[7], 10 * k, 150 * k, letter), number: letters(titled ? str(np, nn) : '', style[7], 7.5 * k, 60 * k, letter) }
  if (set && card < 78) m.scan = new URL(`decks/${set}/${String(card).padStart(2, '0')}.webp`, location.href).href
  const painter = painters.reduce((a, b) => (b.load < a.load ? b : a))
  painter.load++
  jobs.set(m.id, { layer, painter, cards })
  painter.w.postMessage(m)
}

// ---- Sound ----
let ear, port, pending = [[1, 0, 0, 0, 0]], opening = false
async function listen() {
  if (ear) { if (ear.state !== 'running' && !document.hidden) ear.resume(); return }
  if (opening) return
  opening = true
  try {
    ear = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' })
    ear.resume()
    try { await ear.audioWorklet.addModule('sound.js') } catch { await ear.audioWorklet.addModule(URL.createObjectURL(new Blob([await (await fetch('sound.js')).text()], { type: 'text/javascript' }))) }
    const node = new AudioWorkletNode(ear, 'arcanum', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { module, seed: crypto.getRandomValues(new Uint32Array(1))[0], first: pending } })
    node.connect(ear.destination)
    port = node.port
  } catch (err) { console.warn('no sound here:', err) }
}
function sound(...m) {
  if (port) port.postMessage(m)
  else if (m[0] !== 0) pending = [...pending.filter((q) => q[0] !== m[0]), m]
}

// ---- Page ----
const held = {}
/// Changes only what differs, so a slider being dragged or a box being typed in stays put.
function morph(a, b) {
  const old = [...a.childNodes], next = [...b.childNodes]
  next.forEach((n, i) => {
    const o = old[i]
    if (!o) a.append(n)
    else if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) o.replaceWith(n)
    else if (o.nodeType !== 1) { if (o.data !== n.data) o.data = n.data }
    else {
      for (const { name } of [...o.attributes]) if (!n.hasAttribute(name) && name !== 'style') o.removeAttribute(name)
      for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value)
      if (o !== document.activeElement) { if (o.nodeName === 'INPUT') { o.value = n.getAttribute('value') ?? (o.id === 'code' ? '' : o.value); o.checked = n.hasAttribute('checked') } else if (o.nodeName === 'TEXTAREA') o.value = n.textContent }
      if (o.nodeName !== 'TEXTAREA') morph(o, n)
    }
  })
  old.slice(next.length).forEach((o) => o.remove())
}
const page = {
  h_log: (p, n) => console.log(str(p, n)),
  h_html(ip, il, p, n) {
    const id = str(ip, il), s = str(p, n), el = $(id)
    if (held[id] === s) return
    held[id] = s
    const t = document.createElement('template')
    t.innerHTML = s
    const key = (x) => x.querySelector?.('.sheet')?.dataset.k
    if (key(el) !== key(t.content) || !el.firstChild) el.replaceChildren(t.content)
    else morph(el, t.content)
  },
  h_class: (ip, il, p, n, on) => $(str(ip, il)).classList.toggle(str(p, n), !!on),
  h_css: (np, nn, p, n) => document.documentElement.style.setProperty(str(np, nn), str(p, n)),
  h_label(i, x, y, show, wide) {
    const el = $('labels').children[i]
    if (!el) return
    el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,0)`
    el.style.opacity = show
    el.style.maxWidth = wide ? wide.toFixed(0) + 'px' : ''
    el.className = wide ? 'full' : ''
  },
  h_store(kp, kn, p, n) { try { localStorage.setItem('arcanum.' + str(kp, kn), str(p, n)) } catch {} },
  h_copy(p, n) {
    const s = str(p, n)
    const old = () => { const t = document.createElement('textarea'); t.value = s; document.body.append(t); t.select(); document.execCommand('copy'); t.remove() }
    navigator.clipboard ? navigator.clipboard.writeText(s).catch(old) : old()
  },
  h_today(p, n) {
    const d = new Date(), iso = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-')
    const b = bytes.encode(iso + '|' + d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })).subarray(0, n)
    new Uint8Array(e.memory.buffer, p >>> 0, n).set(b)
    return b.length
  },
  h_sound: sound,
  h_buzz: (ms) => { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms) },
  h_paint: paint,
}

// ---- Hands ----
function hands() {
  let then = 0
  const send = (kind) => (v) => {
    if (!v.isPrimary) return
    if (kind === 0) { canvas.setPointerCapture?.(v.pointerId); document.activeElement?.blur?.(); listen() }
    e.ar_pointer(app, kind, v.clientX, v.clientY, Math.min((v.timeStamp - then) / 1000, 0.1), v.pointerType === 'mouse' ? 0 : 1)
    then = v.timeStamp
  }
  canvas.addEventListener('pointerdown', send(0)); canvas.addEventListener('pointermove', send(1)); canvas.addEventListener('pointerup', send(2))
  canvas.addEventListener('pointercancel', send(3)); canvas.addEventListener('pointerleave', send(3))
  canvas.addEventListener('wheel', (v) => { v.preventDefault(); e.ar_wheel(app, Math.abs(v.deltaX) > Math.abs(v.deltaY) ? v.deltaX : v.deltaY) }, { passive: false })
  canvas.addEventListener('contextmenu', (v) => v.preventDefault())
  document.addEventListener('click', (v) => { const b = v.target.closest('[data-a]'); if (b) { listen(); tell(3, b.dataset.a, b.dataset.v) } })
  document.addEventListener('input', (v) => { const t = v.target; if (t.dataset.i) tell(4, t.dataset.i, t.type === 'checkbox' ? (t.checked ? '1' : '0') : t.value) })
  const keys = { ArrowLeft: 0, ArrowRight: 1, Enter: 2, ' ': 2, Escape: 3, ArrowUp: 4, ArrowDown: 5 }
  addEventListener('keydown', (v) => {
    const k = keys[v.key], at = document.activeElement, typing = at?.matches?.('input,textarea')
    if (k === undefined || v.metaKey || v.ctrlKey || v.altKey) return
    if (typing && k !== 3) return
    if (k === 2 && at?.matches?.('button')) return
    if ((k === 4 || k === 5) && at?.closest?.('#panel')) return
    if (typing) at.blur()
    v.preventDefault(); listen(); e.ar_key(app, k)
  })
  let rest
  addEventListener('deviceorientation', (v) => {
    if (v.beta == null || !coarse) return
    const side = Math.abs(screen.orientation?.angle ?? 0) === 90
    const a = side ? v.beta : v.gamma, b = side ? -v.gamma : v.beta
    rest = rest ? [rest[0] * 0.99 + a * 0.01, rest[1] * 0.99 + b * 0.01] : [a, b]
    const c = (x) => Math.max(-1, Math.min(1, x / 22))
    e.ar_lean(app, c(a - rest[0]), c(b - rest[1]))
  })
  document.addEventListener('visibilitychange', () => { if (ear) document.hidden ? ear.suspend() : ear.resume() })
}

// ---- Time ----
function size() {
  const w = innerWidth, h = innerHeight, fixed = +query.get('scale')
  small = coarse && Math.min(w, h) < 600
  const most = small ? 1.7e6 : 3.6e6
  const ratio = fixed || Math.min(devicePixelRatio || 1, 2, Math.sqrt(most / (w * h))) * scale
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio)
  e.ar_size(app, w, h, ratio, small ? 1 : 0, calm.matches ? 1 : 0)
}
let last = 0, slow = 0, quick = 0
function frame(t) {
  if (!alive) return
  requestAnimationFrame(frame)
  const dt = last ? (t - last) / 1000 : 0.016
  last = t
  if (mipsDue) mips()
  e.ar_frame(app, dt)
  // Give up some sharpness rather than smoothness.
  if (!query.get('scale') && dt < 0.25) {
    slow = dt > 0.024 ? slow + 1 : Math.max(0, slow - 0.5)
    if (slow > 45 && scale > 0.55) { slow = 0; scale *= 0.82; size() }
  }
  if (painted > 5 || t - begun > 6000) document.body.classList.add('ready')
}
let begun = 0
function fail(title, why) { $('boot').innerHTML = `<h1>${title}</h1><p>${why}</p>`; $('boot').className = 'stuck' }

async function main() {
  if (!startGraphics()) return fail('Velvet needs WebGL 2', 'Any current version of Chrome, Edge, Firefox or Safari has it. Try one of those, or turn on hardware acceleration.')
  const fonts = Promise.all(faces.map((f) => document.fonts.load(f.replace('1px', '20px'), 'AXV')))
  const res = await fetch('arcanum.wasm')
  if (!res.ok) throw Error('arcanum.wasm: ' + res.status)
  module = await WebAssembly.compile(await res.arrayBuffer())
  e = (await WebAssembly.instantiate(module, { env: { ...graphics, ...page } })).exports
  e.__wasm_call_ctors?.()
  await hire()
  await fonts.catch(() => {})
  app = e.ar_open(...crypto.getRandomValues(new Uint32Array(2)))
  for (const key of ['settings', 'decks', 'journal']) { let v = ''; try { v = localStorage.getItem('arcanum.' + key) || '' } catch {} if (v) tell(0, key, v) }
  size()
  tell(1)
  hands()
  let due
  addEventListener('resize', () => { clearTimeout(due); due = setTimeout(size, 60) })
  calm.addEventListener?.('change', size)
  canvas.addEventListener('webglcontextlost', (v) => { v.preventDefault(); alive = false })
  canvas.addEventListener('webglcontextrestored', () => { startGraphics(); size(); tell(2); alive = true; last = 0; requestAnimationFrame(frame) })
  begun = performance.now()
  alive = true
  requestAnimationFrame(frame)
  window.arcanum = { get painted() { return painted }, get busy() { return jobs.size }, get scale() { return scale }, tell, step: (n) => { for (let i = 0; i < n; i++) e.ar_frame(app, 1 / 60) } }
}
main().catch((err) => { console.error(err); fail('The cards won’t come out', 'Something went wrong while opening Velvet. Reloading usually fixes it.') })

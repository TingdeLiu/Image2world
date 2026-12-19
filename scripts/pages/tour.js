const get = id => document.querySelector(id)
const stage = get('#stage'), video = get('video'), label = get('#status')
const play = get('#play'), range = get('input'), reset = get('#reset')
const source = get('#source'), original = get('#original')
const mode = get('select')
const intro = get('#intro')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
let elapsed = reduced ? 5000 : 0
let running = !reduced, ready = false, yaw = 0, pitch = 0, progress = 0
function run(value) {
  running = value
  play.textContent = value ? 'Pause' : progress >= 1 ? 'Replay' : 'Play'
}
function compare(show) {
  run(false)
  elapsed = 5000
  intro.hidden = true
  original.hidden = !show
  source.setAttribute('aria-pressed', String(show))
  source.querySelector('b').textContent = show ? 'Back to tour' : 'View input photo'
  label.textContent = show ? 'Original photo' : ready ? '3D simulation' : 'Video preview'
}
const detail = !new URLSearchParams(location.search).has('light')
if (!detail) {
  get('#quality').href = './'
  get('#quality').textContent = 'Full · 29 MB'
}
label.textContent = 'Photo · Loading 3D'
run(running)
play.onclick = () => run(!running)
stage.onpointerdown = e => {
  if (e.target !== mode && e.target !== video) run(false)
}
source.onclick = () => compare(original.hidden)
async function start() {
  const {points, scale, height} = await (await fetch('route.json')).json()
  const map = get('#map'), ctx = map.getContext('2d'), image = new Image()
  image.src = 'map.png'
  await image.decode()
  map.width = image.width
  map.height = image.height
  const length = points.at(-1)[4]
  function draw(point) {
    ctx.drawImage(image, 0, 0)
    ctx.beginPath()
    for (const p of points) ctx.lineTo(p[2], p[3])
    ctx.lineWidth = 5
    ctx.strokeStyle = '#006d66'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(point[2], point[3], 6, 0, 2 * Math.PI)
    ctx.fillStyle = '#ff943e'
    ctx.fill()
    ctx.strokeStyle = '#18242a'
    ctx.lineWidth = 2
    ctx.stroke()
  }
  draw(points[0])
  const THREE = await import('three')
  const { SplatMesh, SparkRenderer } = await import('./spark.js')
  const renderer = new THREE.WebGLRenderer()
  renderer.setClearColor(0x0d1822)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(76, 1, .05, 80)
  scene.add(new SparkRenderer({renderer}))
  const office = new SplatMesh({url:detail ? './office-1920k.spz' : './office.spz'})
  office.rotation.x = Math.PI
  office.scale.setScalar(scale)
  office.position.y = height
  scene.add(office)
  await office.initialized
  const {makeTour} = await import('./robot.js?v=spot1')
  const pose = await makeTour(scene,office,SplatMesh,points,height,scale)
  mode.disabled = false
  mode.onpointerdown = () => run(false)
  mode.onchange = () => {
    yaw = pitch = 0
    compare(false)
  }
  const canvas = renderer.domElement
  renderer.setPixelRatio(Math.min(devicePixelRatio, detail ? 1.75 : 1))
  new ResizeObserver(() => {
    camera.aspect = stage.clientWidth / stage.clientHeight
    camera.updateProjectionMatrix()
    renderer.setSize(stage.clientWidth, stage.clientHeight, false)
  }).observe(stage)
  stage.prepend(canvas)
  canvas.onpointerdown = e => {
    if (elapsed < 5000) compare(false)
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return
    yaw -= e.movementX * .005
    pitch = Math.max(-1.45, Math.min(1.45, pitch - e.movementY * .005))
  }
  play.onclick = () => {
    const resume = !running
    if (!original.hidden) compare(false)
    if (progress === 1) {
      progress = yaw = pitch = 0
      if (mode.value === 'Auto tour' && !reduced) elapsed = 0
    }
    run(resume)
  }
  range.onpointerdown = () => run(false)
  range.oninput = () => {
    progress = Number(range.value) / 1000
    compare(false)
  }
  reset.onclick = () => {
    progress = yaw = pitch = 0
    compare(false)
  }
  let last = performance.now(), previous = -1, point, i
  function frame(now) {
    const delta = Math.min(now - last, 100)
    if (running && elapsed < 5000) {
      elapsed = Math.min(5000,elapsed+delta)
    } else if (running) {
      progress = Math.min(1, progress + delta / 11000)
      if (progress === 1) run(false)
    }
    const reveal = Math.min(1,Math.max(0,(elapsed-1200)/3200))
    intro.hidden = elapsed >= 1950
    intro.style.opacity = 1 - THREE.MathUtils.smoothstep(elapsed,1100,1950)
    const caption = !original.hidden ? 'Original photo' : elapsed < 1450 ? 'Original photo'
      : elapsed < 5000 ? '3D overview' : '3D simulation'
    if (label.textContent !== caption) label.textContent = caption
    last = now
    if (progress !== previous) {
      const distance = progress * length
      i = Math.max(1, points.findIndex(p => p[4] >= distance))
      const a = points[i-1], b = points[i]
      point = a.map((v,k) => v + (b[k]-v)*(distance-a[4])/(b[4]-a[4]))
      // Navigation uses Z-up. Three.js uses Y-up, with -Z forward.
      camera.position.set(point[0], height, -point[1])
      range.value = Math.round(progress * 1000)
      get('output').value = distance.toFixed(2) + ' / ' + length.toFixed(2) + ' m'
      draw(point)
      previous = progress
    }
    // Turn back towards the office before reaching the corridor wall.
    pose(camera,point,mode.value,progress,yaw,pitch,reveal)
    if (mode.value === 'First person') {
      camera.position.set(point[0], height, -point[1])
      const turn = THREE.MathUtils.smoothstep(progress, .64, .97)
      camera.rotation.set(pitch, yaw + .81 * Math.min(progress * 4, 1) - Math.PI * turn, 0, 'YXZ')
    }
    renderer.render(scene, camera)
    requestAnimationFrame(frame)
  }
  frame(last)
  ready = true
  video.pause()
  video.hidden = true
  play.disabled = reset.disabled = range.disabled = false
  run(running)
}
start().catch(error => {
  console.warn(error)
  mode.hidden = true
  intro.hidden = true
  video.hidden = false
  if (running) video.play().catch(() => {})
  label.textContent = 'Video preview · 3D needs WebGL 2'
  get('.tools').hidden = true
  get('.tools').style.display = 'none'
})

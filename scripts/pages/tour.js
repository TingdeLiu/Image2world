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
  const {points, scale, height, walkable, clear, resolution} = await (await fetch('route.json')).json()
  const map = get('#map'), ctx = map.getContext('2d'), image = new Image()
  image.src = 'map.png'
  await image.decode()
  map.width = image.width
  map.height = image.height
  function cell(x,y) {
    return [points[0][2]+(x-points[0][0])/resolution,points[0][3]-(y-points[0][1])/resolution]
  }
  function inside(grid,x,y) {
    const [u,v] = cell(x,y)
    return grid[Math.floor(v)]?.[Math.floor(u)] === '1'
  }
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
  const {makeTour} = await import('./robot.js?v=drive1')
  const pose = await makeTour(scene,office,SplatMesh,points,height,scale,(x,y)=>inside(clear,x,y))
  let driver = null
  const keys = new Set()
  const pad = get('#drive')
  pad.hidden = false
  function leaveDrive() {
    keys.clear()
    if (!driver) return
    driver = null
    previous = -1
    yaw = pitch = 0
    mode.value = 'Auto tour'
  }
  function takeControl(key) {
    if (!driver) {
      const [x,y] = point
      const a = points[Math.max(0,i-1)], b = points[i]
      driver = {x,y,heading:Math.atan2(b[0]-a[0],a[1]-b[1]),distance:0,motion:0}
      if (mode.value === 'Auto tour') mode.value = 'Follow'
      yaw = pitch = 0
    }
    compare(false)
    keys.add(key)
  }
  const bindings = {ArrowUp:'w',ArrowDown:'s',ArrowLeft:'a',ArrowRight:'d',
    KeyW:'w',KeyA:'a',KeyS:'s',KeyD:'d'}
  window.addEventListener('keydown',e=>{
    const key = bindings[e.code]
    if (!key || e.ctrlKey || e.metaKey || e.altKey ||
        (e.code.startsWith('Arrow') && [mode,range].includes(e.target))) return
    e.preventDefault()
    if (!e.repeat) takeControl(key)
  })
  window.addEventListener('keyup',e=>keys.delete(bindings[e.code]))
  window.addEventListener('blur',()=>keys.clear())
  for (const button of pad.querySelectorAll('button')) {
    button.onpointerdown = e=>{
      button.setPointerCapture(e.pointerId)
      takeControl(button.dataset.key)
    }
    button.onlostpointercapture = () => keys.delete(button.dataset.key)
  }
  function drive(dt) {
    const turn = Number(keys.has('a'))-Number(keys.has('d'))
    const step = (Number(keys.has('w'))-Number(keys.has('s')))*dt*.95
    driver.heading += turn*dt*1.95
    let blocked = false
    const n = Math.ceil(Math.abs(step)/.02)
    for (let j=0;j<n;j++) {
      const x = driver.x + Math.sin(driver.heading)*step/n
      const y = driver.y - Math.cos(driver.heading)*step/n
      if (!inside(walkable,x,y)) { blocked = true; break }
      driver.x=x
      driver.y=y
      driver.distance+=step/n
    }
    driver.motion = Math.max(0,Math.min(1,driver.motion + (step && !blocked ? 1 : -1)*dt*8))
    const {x,y,distance} = driver
    play.textContent = 'Tour'
    draw([x,y,...cell(x,y)])
    get('output').value = blocked ? 'Blocked' : 'Manual'
    return [x,y,0,0,distance]
  }
  mode.disabled = false
  mode.onpointerdown = () => run(false)
  mode.onchange = () => {
    if (mode.value === 'Auto tour') leaveDrive()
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
    leaveDrive()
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
    leaveDrive()
    progress = Number(range.value) / 1000
    compare(false)
  }
  reset.onclick = () => {
    leaveDrive()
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
    const caption = !original.hidden ? 'Original photo' : driver ? 'Manual drive' : elapsed < 1450 ? 'Original photo'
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
    const current = driver ? drive(delta/1000) : point
    pose(camera,current,mode.value,progress,yaw,pitch,reveal,driver)
    if (mode.value === 'First person') {
      camera.position.set(current[0], height, -current[1])
      const turn = THREE.MathUtils.smoothstep(progress, .64, .97)
      camera.rotation.set(pitch, driver ? driver.heading + Math.PI + yaw : yaw + .81 * Math.min(progress * 4, 1) - Math.PI * turn, 0, 'YXZ')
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

import * as T from 'three'

// A cutaway of the same captured splats keeps the roof out of the chase camera.
export async function makeTour(scene, office, SplatMesh, points, height, scale) {
  const cut = new SplatMesh({constructSplats: splats => {
    office.forEachSplat((_, center, size, rotation, alpha, color) => {
      const y = height - center.y * scale
      if (y < -.14 || y > 1.24 || Math.abs(center.x) > 3.9 ||
          center.z < -1.6 || center.z > 5 || size.length() > .65) return
      splats.pushSplat(center, size, rotation, alpha, color)
    })
  }})
  await cut.initialized
  cut.rotation.copy(office.rotation)
  cut.position.copy(office.position)
  cut.scale.copy(office.scale)
  const group = new T.Group(), rover = new T.Group()
  group.add(cut, rover, new T.HemisphereLight(0xffffff, 0x94b8cc, 2))
  const sun = new T.DirectionalLight(0xfff0cc, 2.2)
  sun.position.set(-4, 9, 3)
  const grid = new T.GridHelper(40, 80, 0x315062, 0x203540)
  grid.position.y = -.12
  group.add(sun, grid)
  scene.add(group)
  const shell = new T.MeshStandardMaterial({color:0xf5f8ff, roughness:.37})
  const tire = new T.MeshStandardMaterial({color:0x142332})
  const orange = new T.MeshStandardMaterial({color:0xff7c18})
  const led = new T.MeshBasicMaterial({color:0x27fff1})
  function part(geometry, material, x, y, z) {
    const mesh = new T.Mesh(geometry, material)
    mesh.position.set(x,y,z)
    rover.add(mesh)
    return mesh
  }
  function disk(r,h,y,mat) {
    return part(new T.CylinderGeometry(r,r,h,40),mat,0,y,0)
  }
  disk(.24,.006,.003,new T.MeshBasicMaterial({color:0x001222,transparent:true,opacity:.46}))
  disk(.195,.14,.15,tire)
  disk(.206,.055,.23,orange)
  disk(.203,.09,.3,shell)
  disk(.085,.12,.4,tire)
  disk(.104,.045,.477,orange)
  disk(.096,.015,.506,led)
  part(new T.BoxGeometry(.23,.079,.048),tire,0,.3,.168)
  const wheels = []
  for (const sign of [-1,1]) {
    part(new T.BoxGeometry(.055,.027,.02),led,sign*.066,.302,.195)
    const wheel = part(new T.CylinderGeometry(.113,.113,.054,32),tire,sign*.209,.113,0)
    wheel.rotation.z = Math.PI/2
    const hub = part(new T.CylinderGeometry(.074,.074,.059,24),shell,sign*.209,.113,0)
    hub.rotation.z = Math.PI/2
    const spoke = new T.Mesh(new T.BoxGeometry(.115,.062,.025),orange)
    hub.add(spoke)
    wheels.push(hub)
    part(new T.BoxGeometry(.062,.025,.02),orange,sign*.072,.173,-.179)
  }
  const route = points.map(([x,y])=>new T.Vector3(x,.065,-y))
  const tube = new T.TubeGeometry(new T.CatmullRomCurve3(route),160,.035,8,false)
  group.add(new T.Mesh(tube,led))
  const beacon = new T.Mesh(new T.TorusGeometry(.24,.033,10,40),led)
  beacon.rotation.x = Math.PI/2
  beacon.position.copy(route.at(-1))
  group.add(beacon)
  const aim = new T.Vector3(), eye = new T.Vector3()
  const overview = new T.Vector3(-.6,.1,-1.7)
  const smooth = T.MathUtils.smoothstep
  return (camera, point, index, mode, progress, yaw, pitch) => {
    office.visible = mode === 'First person'
    group.visible = !office.visible
    if (office.visible) return
    const [x,y,,,distance] = point
    rover.position.set(x,.04,-y)
    const dir = route[Math.min(index+5,route.length-1)].clone().sub(route[Math.max(0,index-5)])
    const heading = Math.atan2(dir.x,dir.z)
    rover.rotation.y = heading
    for (const wheel of wheels) wheel.rotation.y = -distance/.113
    const follow = mode === 'Follow' ? 1 : mode === 'Overview' ? 0 :
      smooth(progress,.1,.35)*(1-smooth(progress,.78,1))
    const angle = heading + Math.PI + yaw
    const radius = Math.max(4.35,4.7 / camera.aspect)
    const orbit = yaw - .38 + (mode === 'Auto tour' ? progress*1.2 : 0)
    eye.set(Math.sin(orbit)*radius, radius*1.12, Math.cos(orbit)*radius).add(overview)
    const chase = new T.Vector3(x+Math.sin(angle)*1.48,1.19,-y+Math.cos(angle)*1.48)
    eye.lerp(chase,follow)
    aim.copy(overview).lerp(new T.Vector3(x,.33,-y),follow)
    eye.y += pitch * (1.2 - follow*.48)
    camera.position.copy(eye)
    camera.lookAt(aim)
  }
}

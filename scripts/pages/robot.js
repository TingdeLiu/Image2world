import * as T from 'three'

// A cutaway of the same captured splats keeps the roof out of the chase camera.
export async function makeTour(scene, office, SplatMesh, points, height, scale, cameraClear) {
  // Fit the near-floor layer of this office in 10 cm bins. Reject furniture.
  const bins = new Map()
  const key = (x,z) => x*1000+z
  function floor(x,z) {
    const ix = Math.round(x*10), iz = Math.round(z*10)
    let sum = 0, weight = 0
    for (let i=ix-2;i<=ix+2;i++) for (let j=iz-2;j<=iz+2;j++) {
      const cell = bins.get(key(i,j))
      if (!cell) continue
      const w = Math.max(0,5-(x*10-i)**2-(z*10-j)**2)
      sum += w*cell.sum/cell.count
      weight += w
    }
    return weight ? sum/weight : 0
  }
  const cut = new SplatMesh({constructSplats: splats => {
    office.forEachSplat((_, center, size, rotation, alpha, color) => {
      const y = height - center.y * scale
      // The office ceiling slopes from ~2.50 m to 2.58 m, with a
      // suspended light layer just below it. Keep walls to the ceiling trim.
      const ceiling = 2.405 + .018*T.MathUtils.clamp(center.z*scale,-1,5)
      // Project distant scenery onto the window plane in the overhead copy.
      // Keep the original viewing rays so the windows still have a backdrop.
      if (y >= ceiling || y < -.14) return
      const depth = (center.z+.45*center.x)*scale
      if (depth > 4.65 && center.z*scale > 3) {
        const ratio = 4.65/depth
        splats.pushSplat(center.clone().multiplyScalar(ratio),size.clone().multiplyScalar(ratio),
          rotation,alpha,color)
        return
      }
      if (y>-.035 && y<.045 && alpha>.1) {
        const id = key(Math.round(center.x*scale*10),Math.round(-center.z*scale*10))
        if (!bins.has(id)) bins.set(id,{sum:0,count:0})
        const cell = bins.get(id)
        cell.sum += y
        cell.count++
      }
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
  // Stylized Spot, not a CAD model. Local +Z points towards the head.
  const yellow = new T.MeshStandardMaterial({color:0xffba04,roughness:.48})
  const black = new T.MeshStandardMaterial({color:0x151b21,roughness:.65})
  const grey = new T.MeshStandardMaterial({color:0x48515a,metalness:.4})
  const led = new T.MeshBasicMaterial({color:0x27fff1})
  const body = new T.Group()
  rover.add(body)
  function part(parent, geometry, material, x=0, y=0, z=0) {
    const mesh = new T.Mesh(geometry,material)
    mesh.position.set(x,y,z)
    parent.add(mesh)
    return mesh
  }
  function box(w,h,l,mat,x,y,z) {
    return part(body,new T.BoxGeometry(w,h,l),mat,x,y,z)
  }
  function shadow(parent,radius) {
    const ring = new T.RingGeometry(0,radius,32,8)
    const coords = ring.attributes.position
    const colors = []
    for (let i=0;i<coords.count;i++) {
      const r = Math.hypot(coords.getX(i),coords.getY(i))/radius
      colors.push(.02,.015,.01,(1-r*r)**2)
    }
    ring.setAttribute('color',new T.Float32BufferAttribute(colors,4))
    const shade = part(parent,ring,new T.MeshBasicMaterial({
      vertexColors:true,transparent:true,depthWrite:false,opacity:.58
    }),0,.014)
    shade.renderOrder = 20
    shade.rotation.x = -Math.PI/2
    return shade
  }
  shadow(rover,.32).scale.y = 1.65
  box(.235,.158,.68,black,0,0,0)
  box(.25,.113,.56,yellow,0,.027,0)
  box(.19,.012,.44,black,0,.087,0)
  box(.198,.128,.112,yellow,0,.01,.317)
  box(.205,.083,.045,black,0,.014,.366)
  box(.187,.085,.045,yellow,0,.026,-.338)
  box(.139,.052,.016,black,0,.023,-.366)
  const legs = []
  for (const side of [-1,1]) {
    box(.019,.011,.39,grey,side*.075,.098,0)
    box(.042,.012,.009,led,side*.04,.025,-.376)
    part(body,new T.SphereGeometry(.021,12,8),grey,side*.053,.013,.386)
    for (const end of [-1,1]) {
      const z = end*.275
      part(body,new T.CylinderGeometry(.085,.085,.116,24),yellow,side*.144,0,z).rotation.z=Math.PI/2
      part(body,new T.CylinderGeometry(.061,.061,.013,24),black,side*.205,0,z).rotation.z=Math.PI/2
      const upper = part(rover,new T.CylinderGeometry(.041,.027,1,12),black)
      const lower = part(rover,new T.CylinderGeometry(.024,.014,1,12),grey)
      const knee = part(rover,new T.SphereGeometry(.041,16,10),black)
      const pad = part(rover,new T.SphereGeometry(.033,12,8),black)
      legs.push({side,end,z,upper,lower,knee,pad,contact:shadow(rover,.105)})
    }
  }
  const up = new T.Vector3(0,1,0)
  function link(mesh,a,b) {
    const axis = a.clone().sub(b)
    mesh.scale.y = axis.length()
    mesh.position.copy(a).lerp(b,.5)
    mesh.quaternion.setFromUnitVectors(up,axis.normalize())
  }
  // Anchor each planted foot to a fixed world point until its next swing.
  const total = points.at(-1)[4]
  function at(distance) {
    const d = T.MathUtils.clamp(distance,0,total)
    const i = Math.max(1,points.findIndex(p=>p[4]>=d))
    const a=points[i-1], b=points[i]
    return new T.Vector3(a[0],0,-a[1]).lerp(new T.Vector3(b[0],0,-b[1]),(d-a[4])/(b[4]-a[4]))
  }
  function direction(d) {
    const delta = at(d+.4).sub(at(d-.4))
    return Math.atan2(delta.x,delta.z)
  }
  function stride(distance,progress,heading,driver) {
    const cycle = distance/.48
    const weight = driver ? driver.motion : Math.min(1,progress*22,(1-progress)*22)
    body.position.y = .46 + .008*Math.cos(cycle*4*Math.PI)*weight
    for (const {side,end,z,upper,lower,knee,pad,contact} of legs) {
      const phase = cycle + (side===end ? 0 : .5)
      const t = phase-Math.floor(phase)
      const swing = Math.max(0,2*t-1)
      const anchor = distance + (.25-t)*.48
      function plant(d) {
        if (driver) {
          const foot = new T.Vector3(side*.185,0,z+(d-distance)*weight)
          const world = foot.clone().applyAxisAngle(up,heading).add(rover.position)
          foot.y = floor(world.x,world.z)-rover.position.y
          return foot
        }
        const fixed = new T.Vector3(side*.185,0,z).applyAxisAngle(up,direction(d)).add(at(d))
        fixed.y = floor(fixed.x,fixed.z)
        return fixed.sub(rover.position).applyAxisAngle(up,-heading)
      }
      const foot = pad.position.copy(plant(anchor)).lerp(plant(anchor+.48),smooth(swing,0,1))
      const lift = .062*weight*Math.sin(Math.PI*swing)**2
      contact.position.copy(foot)
      contact.position.y += .012
      contact.material.opacity = .85-8*lift
      foot.y += .031+lift
      const hip = new T.Vector3(side*.174,body.position.y,z)
      // Solve two equal-length links in the sagittal plane.
      const axis = hip.clone().sub(foot)
      const bend = new T.Vector3(0,axis.z,-axis.y).normalize()
      knee.position.copy(hip).lerp(foot,.5).addScaledVector(bend,
        Math.sqrt(Math.max(0,.29**2-axis.lengthSq()/4)))
      link(upper,hip,knee.position)
      link(lower,knee.position,foot)
    }
  }
  const route = points.map(([x,y])=>new T.Vector3(x,floor(x,-y)+.022,-y))
  const tube = new T.TubeGeometry(new T.CatmullRomCurve3(route),160,.016,8,false)
  group.add(new T.Mesh(tube,led))
  const beacon = new T.Mesh(new T.TorusGeometry(.24,.033,10,40),led)
  beacon.rotation.x = Math.PI/2
  beacon.position.copy(route.at(-1))
  group.add(beacon)
  const aim = new T.Vector3(), eye = new T.Vector3()
  const overview = new T.Vector3(-.6,.6,-1.7)
  const smooth = T.MathUtils.smoothstep
  return (camera, point, mode, progress, yaw, pitch, reveal, driver) => {
    office.visible = mode === 'First person'
    group.visible = !office.visible
    if (office.visible) return
    const [x,y,,,distance] = point
    rover.position.set(x,floor(x,-y),-y)
    const heading = driver?.heading ?? direction(distance)
    rover.rotation.y = heading
    stride(distance,progress,heading,driver)
    const follow = mode === 'Follow' ? 1 : mode === 'Overview' ? 0 :
      smooth(progress,0,.22)*(1-smooth(progress,.84,1))
    const angle = heading + Math.PI + yaw + .53
    const radius = Math.max(4.35,4.7 / camera.aspect)
    const orbit = yaw - .38 + (mode === 'Auto tour' ? progress*1.2 : 0)
    eye.set(Math.sin(orbit)*radius*.56, radius*1.56, Math.cos(orbit)*radius*.56).add(overview)
    const chase = new T.Vector3(x+Math.sin(angle)*1.72,1.04,-y+Math.cos(angle)*1.72)
    eye.lerp(chase,follow)
    eye.y += Math.sin(Math.PI*follow)*1.3
    aim.copy(overview).lerp(new T.Vector3(x,.33,-y),follow)
    eye.y += pitch * (1.2 - follow*.48)
    if (reveal < 1) {
      const lift = smooth(reveal,0,1)
      eye.lerp(new T.Vector3(0,height,0),1-lift)
      eye.y += Math.sin(Math.PI*lift)*.75
      aim.lerp(new T.Vector3(0,height,-2.5),1-lift)
    }
    // Use the roofless copy only while the camera is outside the room.
    const indoors = follow > .96 && reveal === 1
    office.visible = indoors
    cut.visible = grid.visible = !indoors
    rover.visible = true
    if (indoors) {
      eye.y = T.MathUtils.clamp(eye.y,.76,1.9)
      const delta = eye.clone().sub(aim)
      const wanted = delta.length()
      delta.normalize()
      for (let d=.05;d<wanted;d+=.05) {
        if (cameraClear(x+delta.x*d,y-delta.z*d)) continue
        eye.copy(aim).addScaledVector(delta,Math.max(.15,d-.08))
        break
      }
      // With a wall immediately behind the robot, use its forward view.
      if (eye.distanceTo(aim)<.82) {
        rover.visible = false
        eye.set(x,.85,-y)
        aim.set(x-Math.sin(angle),.66+pitch*.3,-y-Math.cos(angle))
      }
    }
    camera.position.copy(eye)
    camera.lookAt(aim)
  }
}

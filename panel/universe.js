import * as THREE from './vendor/three.module.min.js'

// 星尘与记忆使用同一透视相机，只有真实数据节点参与拾取、检索和连线。
const TAU = Math.PI * 2
const clamp = THREE.MathUtils.clamp
const vector = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
function randomSource(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
}
function hash(id) {
  let value = 2166136261
  for (const c of id) value = Math.imul(value ^ c.codePointAt(0), 16777619)
  return value >>> 0
}
function rgb(hex) {
  return [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
}
function mix(a,b,t) { return a.map((v,i) => v + (b[i] - v) * t) }

// 大气、星尘、记忆光核和搜索圈分开批绘。颜色在着色器中直接按屏幕色值合成。
const vertex = `
  attribute vec3 tint;
  attribute float diameter, strength, emphasis;
  uniform float pixels, focal, clock;
  varying vec3 vColor;
  varying float opacity, mark;
  void main(){
    vec4 p = modelViewMatrix * vec4(position,1.);
    float scale = clamp(focal / max(1.,-p.z), .34, 2.8);
    float size = diameter * pixels;
    vColor = tint;
    mark = emphasis;
    opacity = strength * smoothstep(5.,90.,-p.z);
    #if LAYER == 0
      size *= scale * min(1.,1050./focal);
    #elif LAYER == 1
      size *= sqrt(scale);
      opacity *= .91 + .09 * sin(clock + position.x);
    #elif LAYER == 2
      size *= clamp(scale, .83, 1.7) * (1. + .42 * mark);
    #elif LAYER == 3
      size *= clamp(1400./focal,.5,1.);
    #endif
    gl_PointSize = max(1.,size);
    gl_Position = projectionMatrix * p;
  }`
const fragment = `
  varying vec3 vColor;
  varying float opacity, mark;
  uniform float halo;
  void main(){
    vec2 d = abs(gl_PointCoord - .5) * 2.;
    float r = length(d);
    if (r >= 1.) discard;
    vec3 light;
    #if LAYER == 0
      light = vColor * exp(-5.5*r*r) * halo;
    #elif LAYER == 2
      float core = 1. - smoothstep(.087,.16,r);
      float glow = exp(-4.8*r) + .44*exp(-8.*r*r);
      float spikes = pow(max(0.,1.-min(d.x,d.y)*42.),2.) * pow(1.-r,3.);
      float ring = 1.-smoothstep(.012,.038,abs(r-.57));
      light = mix(vColor,vec3(1.),.78) * core + vColor * (halo*(glow*.74 + spikes*.86) + mark * ring);
    #elif LAYER == 3
      float ray = exp(-70.*min(d.x,d.y)) * pow(1.-r,2.);
      light = vColor*(exp(-70.*r*r) + halo*(ray*.7 + exp(-6.*r)*.6));
    #else
      light = vColor * (1.-smoothstep(.04,.97,r));
    #endif
    gl_FragColor = vec4(light,opacity);
  }`

export function createUniverse(container, events) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const compact = (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4
  const renderer = new THREE.WebGLRenderer({ alpha:false, antialias:false, powerPreference:'high-performance' })
  renderer.setClearColor(0x060a1b,1)
  const canvas = renderer.domElement
  canvas.id = 'sky-canvas'
  canvas.setAttribute('aria-label','三维记忆星图，拖动旋转，滚轮或双指缩放')
  container.prepend(canvas)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(43,1,1,9800)
  const data = new THREE.Group()
  scene.add(data)
  const uniforms = { pixels:{value:1}, focal:{value:1}, clock:{value:0}, halo:{value:1} }
  let width = 1, height = 1, visible = true, frame = 0, previous = 0, pauseUntil = 0
  let rotate = !reduced.matches, moving = null, selected = null, hover = null
  let distance = 1400, home = 1400, azimuth = 0, elevation = .57, zoom = 1
  const target = vector(), pointers = new Map(), projection = vector()
  const nodes = new Map(), clusters = new Map()
  let stars, search = new Set(), links, selection = null, resume = 0, lost = false

  function layer(index, parent = scene) {
    const pos = [], colors = [], sizes = [], alpha = []
    return {
      add(p, color, size, a) {
        pos.push(p.x,p.y,p.z); colors.push(...color); sizes.push(size); alpha.push(a)
      },
      build() {
        const geo = new THREE.BufferGeometry()
        for (const [key,values,count] of [['position',pos,3],['tint',colors,3],['diameter',sizes,1],['strength',alpha,1],['emphasis',new Float32Array(sizes.length),1]]) {
          geo.setAttribute(key,new THREE.Float32BufferAttribute(values,count))
        }
        const mat = new THREE.ShaderMaterial({ defines:{ LAYER:index }, uniforms, vertexShader:vertex, fragmentShader:fragment,
          transparent:true, depthWrite:false, depthTest:false, blending:THREE.AdditiveBlending })
        const mesh = new THREE.Points(geo,mat)
        mesh.frustumCulled = false
        parent.add(mesh)
        return mesh
      },
    }
  }

  // 银河盘包含四条旋臂，远景恒星分布在球壳上，近景旋臂随轨道视角产生视差。
  function buildGalaxy() {
    const rnd = randomSource(915171), normal = () => rnd()+rnd()+rnd()+rnd()-2
    const cloud = layer(0), dust = layer(1), flares = layer(3), far = layer(4)
    const gold = rgb('#ffac75'), rose = rgb('#ff90c5'), blue = rgb('#4c83ff'), ice = rgb('#64dbff'), violet = rgb('#aa7bff')
    const palette = [ice, violet, blue, violet]
    for (let i=0; i<5800; i++) {
      const phi = Math.acos(2*rnd()-1), a = rnd()*TAU
      const p = vector().setFromSphericalCoords(4200,phi,a)
      far.add(p, mix(ice,[1,1,1],rnd()), 1.1+3*Math.pow(rnd(),7), .24+.66*rnd())
      if (i%22===0) flares.add(p, ice, 8+22*rnd(), .65)
    }
    const n = compact ? 17500 : 35000
    for (let i=0; i<n; i++) {
      const arm = i%4, u = Math.pow(rnd(),.86), r = 16 + u*625
      const angle = arm*TAU/4 + 5.35*Math.pow(u,.78) + .38 + normal()*(.14+.32*(1-u))
      const width = 7+u*22
      const p = vector(r*Math.cos(angle)+normal()*width, normal()*(11+14*(1-u)), r*Math.sin(angle)+normal()*width)
      p.y += Math.sin(angle*2+u)*13*u
      const fade = (1-Math.pow(u,4)) * (.2 + .8 * Math.min(1,u*4))
      const col = mix(mix(gold,rose, Math.min(1,u*6)), palette[arm], Math.min(1,u*3.2))
      const tint = mix(col,[.96,.98,1],Math.pow(rnd(),3)*.86)
      dust.add(p,tint, .85+Math.pow(rnd(),4)*2.65, (.14+.65*rnd())*fade)
      if (i<600) cloud.add(p, col, 65+133*rnd(), (.039+.032*rnd())*fade)
      if (i<650) flares.add(p,tint, 5+17*rnd(),.4*fade)
    }
    // 厚实的中央核球与稀疏外晕。
    for (let i=0; i<5400; i++) {
      const r = 45+530*Math.pow(rnd(),1.3), angle = rnd()*TAU
      const p = vector(r*Math.cos(angle),normal()*(46+r*.14),r*Math.sin(angle))
      dust.add(p,mix(blue,rose,rnd()),1+rnd()*2.1,.13+.41*rnd())
    }
    cloud.add(vector(),gold,240,.59)
    cloud.add(vector(),rose,420,.22)
    flares.add(vector(),[1,.88,.67],175,1)
    cloud.build(); dust.build(); flares.build(); far.build()
  }

  function setData(items, edges) {
    for (const obj of [...data.children]) { data.remove(obj); obj.geometry.dispose(); obj.material.dispose() }
    nodes.clear(); clusters.clear(); search.clear(); selected = hover = selection = null
    const dots = layer(2,data), haze = layer(0,data)
    const groups = new Map()
    for (const node of items) {
      if (node.isEntity) continue
      if (!groups.has(node.region)) groups.set(node.region,[])
      groups.get(node.region).push(node)
    }
    const keys = [...groups.keys()].sort()
    // 近远两圈交错，避开中心光核。各节点使用稳定种子，刷新后维持相对位置。
    const ringSize = keys.length > 7 ? Math.ceil(keys.length*.6) : keys.length
    keys.forEach((key,i) => {
      const members = groups.get(key), theme = events.theme[key]
      const color = '#' + new THREE.Color(`hsl(${theme.hue},${theme.sat}%,${theme.lum}%)`).getHexString()
      const inner = i>=ringSize, slots = inner ? keys.length-ringSize : ringSize
      const angle = ((inner ? i-ringSize : i)+.24)*TAU/slots + (inner ? .48 : 0)
      const r = (inner ? 226 : keys.length < 5 ? 313 : 423) + 24*Math.cos(i*3.5)
      const center = vector(r*Math.cos(angle), Math.sin(angle*3.1)*39, r*Math.sin(angle))
      const radius = Math.min(110, 35+13*Math.sqrt(members.length))
      const cl = { key, label:theme.label, color, center, radius, count:members.length,
        avgImportance:members.reduce((total,n) => total+n.importance,0)/members.length }
      clusters.set(key,cl)
      const tint = rgb(color)
      haze.add(center,tint,radius*2,.148)
      members.sort((a,b) => hash(a.id) - hash(b.id)).forEach((n,j) => {
        const rnd = randomSource(hash(n.id)), a = j*2.39996 + rnd()*.42, rad = Math.sqrt(j/members.length)*radius
        const pos = center.clone().add(vector(Math.cos(a)*rad,(rnd()-.5)*radius*.9,Math.sin(a)*rad))
        const size = 15+19*n.importance+(j===0?10:0)
        const alpha = n.status==='archived'||n.noise ? .44 : .92
        nodes.set(n.id,{ ...n,pos,index:nodes.size,alpha })
        dots.add(pos,tint,size,alpha)
      })
    })
    const adjacent = new Map()
    for (const {src,dst} of edges) {
      const a = nodes.get(src), b = nodes.get(dst)
      if (!!a === !!b) continue
      const id = a ? dst : src
      if (!adjacent.has(id)) adjacent.set(id,[])
      adjacent.get(id).push(a||b)
    }
    for (const en of items.filter(n=>n.isEntity)) {
      const group = adjacent.get(en.id)
      if (!group?.length) continue
      const pos = group.reduce((p,n)=>p.add(n.pos),vector()).multiplyScalar(1/group.length)
      pos.y += 62
      nodes.set(en.id,{ ...en,pos,index:nodes.size,alpha:.86 })
      dots.add(pos,rgb('#a9ffe6'),27,.86)
    }
    stars = dots.build(); haze.build()
    const linePoints = []
    // 曲线只绘制图接口返回的边。高密度场景中让非选中关系保持克制。
    const list = []
    for (const edge of edges) {
      const a = nodes.get(edge.src), b = nodes.get(edge.dst)
      if (!a || !b) continue
      const mid = a.pos.clone().lerp(b.pos,.5)
      mid.y += Math.min(87,a.pos.distanceTo(b.pos)*.21)
      const arc = new THREE.QuadraticBezierCurve3(a.pos,mid,b.pos).getPoints(16)
      for (let i=1; i<arc.length; i++) linePoints.push(arc[i-1],arc[i])
      list.push(edge)
    }
    const geo = new THREE.BufferGeometry().setFromPoints(linePoints)
    geo.setAttribute('color',new THREE.BufferAttribute(new Float32Array(linePoints.length*3),3))
    links = new THREE.LineSegments(geo,new THREE.LineBasicMaterial({ vertexColors:true,transparent:true,opacity:.42,depthWrite:false,blending:THREE.AdditiveBlending }))
    links.userData.edges = list
    data.add(links)
    fitAll(); events.onReady({ clusters:clusters.size })
  }

  function highlights() {
    if (!stars) return
    const { emphasis, strength } = stars.geometry.attributes
    for (const n of nodes.values()) {
      const match = search.has(n.id) || n.id===selected || n===hover
      emphasis.setX(n.index,match ? 1 : 0)
      strength.setX(n.index,match ? 1 : n.alpha * ((search.size || selection) && n.region!==selection ? .26 : 1))
    }
    emphasis.needsUpdate = strength.needsUpdate = true
    const attr = links.geometry.attributes.color, list = links.userData.edges
    const id = hover?.id || selected
    const subtle = new THREE.Color('#7ea7df').multiplyScalar(Math.min(1,42/Math.max(1,list.length)))
    const bright = new THREE.Color('#cafaff')
    list.forEach((e,i) => {
      const col = id && (id===e.src || id===e.dst) ? bright : subtle
      for (let j=i*32; j<(i+1)*32; j++) attr.setXYZ(j,col.r,col.g,col.b)
    })
    attr.needsUpdate = true
    requestFrame()
  }
  function resize() {
    const w = container.clientWidth, h = container.clientHeight
    if (!w || !h) return
    width = w; height = h
    const ratio = Math.min(devicePixelRatio || 1, compact ? 1.25 : 1.8)
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) renderer.setSize(w,h,false)
    camera.aspect = w/h
    // 将选中节点投影到详情面板以外的区域。宽屏左移，竖屏上移。
    const details = container.classList.contains('has-drawer')
    const nextX = details && w>650 ? 169 : 0
    const nextY = details && w<=650 ? Math.max(0,h*.285-25) : 0
    camera.setViewOffset(w,h,nextX,nextY,w,h)
    uniforms.pixels.value = ratio * clamp(Math.min(w,h)/740,.72,1.17)
    uniforms.focal.value = home = Math.max(1270, (w < h*.77 ? 1140 : 1590)/camera.aspect)
    requestFrame()
  }
  function fitAll() {
    azimuth = 0; elevation = .57; zoom = 1; target.set(0,0,0)
    moving = selected = selection = null; search.clear(); highlights(); requestFrame()
  }
  function focus(pos,scale) {
    if (!pos) return
    moving = { from:target.clone(), to:pos.clone(), start:performance.now(), zoom, scale }
    pauseUntil = performance.now()+3600
    requestFrame()
  }
  function requestFrame() {
    if (visible && !lost && !document.hidden && !frame) frame = requestAnimationFrame(draw)
  }
  function draw(time) {
    frame = 0
    if (!visible || lost || document.hidden) return
    if (moving) {
      const t = reduced.matches ? 1 : 1-Math.pow(1-clamp((time-moving.start)/640,0,1),3)
      target.lerpVectors(moving.from,moving.to,t)
      zoom = moving.zoom + (moving.scale-moving.zoom)*t
      if (t>=1) moving = null
    }
    const spin = rotate && !pointers.size && !hover && nodes.size
    if (spin && time>pauseUntil) azimuth += Math.min(50,time-previous)*.000047
    previous = time
    distance = home/zoom
    camera.position.setFromSphericalCoords(distance,Math.PI/2-elevation,azimuth).add(target)
    camera.lookAt(target)
    camera.rotateZ(width < height*.77 ? -1.12 : -.235)
    camera.updateMatrixWorld()
    uniforms.clock.value = reduced.matches ? 0 : time*.001
    renderer.render(scene,camera)
    events.onFrame?.()
    clearTimeout(resume)
    if (spin && time < pauseUntil && !moving) resume = setTimeout(requestFrame,pauseUntil-time)
    else if (spin || moving) requestFrame()
  }
  function screen(pos) {
    if (!pos) return null
    projection.copy(pos).project(camera)
    if (projection.z>1 || projection.z< -1) return null
    return { x:(projection.x+1)*width/2, y:(1-projection.y)*height/2, depth:projection.z }
  }
  function pick(e) {
    const rect = canvas.getBoundingClientRect()
    let best = null, limit = e.pointerType==='touch' ? 21 : 12
    for (const n of nodes.values()) {
      const p = screen(n.pos)
      if (!p) continue
      const d = Math.hypot(p.x+rect.left-e.clientX,p.y+rect.top-e.clientY)
      if (d<limit) { best=n; limit=d }
    }
    return best
  }
  function zoomBy(factor) {
    moving=null; zoom=clamp(zoom/factor,.58,6); pauseUntil=performance.now()+1800; requestFrame()
  }
  function separation() {
    const [a,b] = pointers.values()
    return Math.hypot(a.x-b.x,a.y-b.y)
  }
  function unhover() { if (hover) { hover=null; canvas.style.cursor=''; events.onHover(null); highlights() } }
  canvas.onpointerdown = e => {
    if (e.button!==0) return
    unhover(); moving=null
    for (const p of pointers.values()) p.drag=true
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,drag:!!pointers.size})
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = e => {
    const p = pointers.get(e.pointerId)
    if (!p) {
      if (e.pointerType==='touch' || pointers.size) return
      const node = pick(e)
      if (node!==hover) { hover=node; canvas.style.cursor=node?'pointer':''; highlights() }
      events.onHover(node,e.clientX,e.clientY)
      return
    }
    const dx=e.clientX-p.x, dy=e.clientY-p.y
    if (!p.drag && Math.hypot(dx,dy)<4) return
    p.drag=true
    const pinch = pointers.size===2 ? separation() : 0
    p.x=e.clientX; p.y=e.clientY
    if (pinch) zoomBy(pinch/Math.max(1,separation()))
    else { azimuth-=dx*.005; elevation=clamp(elevation+dy*.0045,-1.48,1.48); requestFrame() }
  }
  canvas.onpointerleave=unhover
  canvas.onpointercancel=canvas.onlostpointercapture=e=>{ pointers.delete(e.pointerId); requestFrame() }
  canvas.onpointerup = e => {
    const p=pointers.get(e.pointerId)
    pointers.delete(e.pointerId); pauseUntil=performance.now()+2400
    requestFrame()
    if (!p || p.drag) return
    const n=pick(e)
    if (n) { api.focusOn(n); events.onPick(n) }
    else { selected=selection=null; events.onPickEmpty(); highlights() }
  }
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoomBy(Math.exp(e.deltaY*.001))},{passive:false})
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault(); lost=true; events.onLost?.()})
  canvas.addEventListener('webglcontextrestored',()=>{lost=false;events.onReady();requestFrame()})
  document.addEventListener('visibilitychange',()=>{ previous=performance.now(); requestFrame() })
  const api = {
    resize, fitAll, setData, zoomBy,
    getClusters:()=>[...clusters.values()],
    project:id=>screen(nodes.get(id)?.pos),
    projectCluster:key=>screen(clusters.get(key)?.center),
    getZoom:()=>zoom,
    focusOn(n) { const item=nodes.get(n.id); if (!item) return; selected=n.id; selection=null; focus(item.pos,2.25); highlights() },
    focusCluster(key) { selection=key; selected=null; focus(clusters.get(key)?.center,1.95); highlights() },
    clearSelection() { selected=selection=null; highlights() },
    setSearchHits(ids) { search=new Set(ids); highlights() },
    setVisible(on) { visible=on; if (on) { resize();requestFrame() } else { cancelAnimationFrame(frame);frame=0;unhover() } },
    applySettings(settings) {
      uniforms.halo.value=settings.halo===false ? 0 : 1
      rotate=!!settings.autoRotate
      requestFrame()
    },
  }
  buildGalaxy(); resize()
  new ResizeObserver(resize).observe(container)
  return api
}

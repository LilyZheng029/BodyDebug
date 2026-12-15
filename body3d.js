// 三维人体渲染模块，交互示例见 demo.js
/* Body3D —— 轻量三维人体渲染器（Canvas 2D，无外部依赖）
 * 用于：部位选择图 / 身体关注度热力图
 * 交互：手指或鼠标拖动旋转，点击部位回调，标签切换正/背面
 */
(function () {
  'use strict';

  /* ---------------- 配色 ---------------- */
  const C_NEUTRAL = '#dadace';               // 头颈、无归属部位
  const C_BASE = '#cfdcc7';                  // 未选中肌群
  const C_SELECTED = '#2f6a51';              // 选中
  const C_HOVER = '#b2c9a9';
  const C_SEAM = 'rgba(255, 255, 250, 0.46)'; // 肌群分界线
  const HEAT = ['#e2e2d4', '#c6d9c1', '#99bd9d', '#6b9d7b', '#2a684f'];

  // 肌群之间的微差色，让分块在光照下也能读出来
  const REGION_TINT = {
    chest: '#e3eade',
    back: '#dee6d9',
    shoulder: '#e2e9dc',
    arm: '#e1e9dc',
    abdomen: '#e6ebe0',
    waist: '#e4e9dd',
    hip: '#dfe5da',
    thigh: '#e1e8dc',
    calf: '#e3eadf'
  };

  const SHADES = 128;                         // 明暗分档数（预生成色表）
  const shadeCache = new Map();

  function hexToRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  function buildShadeTable(hex) {
    if (shadeCache.has(hex)) return shadeCache.get(hex);
    const [r, g, b] = hexToRgb(hex);
    const table = new Array(SHADES);
    for (let i = 0; i < SHADES; i++) {
      const k = 0.52 + (i / (SHADES - 1)) * 0.55;   // 0.44 ~ 1.10
      const c = (x) => Math.max(0, Math.min(255, Math.round(x * k)));
      table[i] = 'rgb(' + c(r) + ',' + c(g) + ',' + c(b) + ')';
    }
    shadeCache.set(hex, table);
    return table;
  }

  /* ---------------- 形体数据（单位：身高=1，y 向上） ---------------- */
  // 躯干：竖直椭圆环堆叠 [y, 半宽rx, 半深rz]
  const TORSO = [
    [0.487, 0.091, 0.060],
    [0.501, 0.094, 0.062],
    [0.515, 0.097, 0.064],
    [0.535, 0.099, 0.065],
    [0.555, 0.099, 0.066],
    [0.575, 0.096, 0.066],
    [0.612, 0.083, 0.061],
    [0.650, 0.077, 0.058],
    [0.692, 0.082, 0.060],
    [0.732, 0.091, 0.063],
    [0.772, 0.100, 0.063],
    [0.800, 0.106, 0.060],
    [0.816, 0.110, 0.057],
    [0.830, 0.106, 0.053],
    [0.842, 0.092, 0.049],
    [0.852, 0.070, 0.044],
    [0.862, 0.046, 0.039],
    [0.872, 0.030, 0.031],
    [0.884, 0.027, 0.029],
    [0.902, 0.029, 0.031]
  ];

  const LEG = [
    [0.520, 0.046, 0.050],
    [0.470, 0.044, 0.048],
    [0.400, 0.037, 0.040],
    [0.322, 0.029, 0.031],
    [0.285, 0.027, 0.029],
    [0.245, 0.029, 0.031],
    [0.180, 0.033, 0.036],
    [0.110, 0.021, 0.023],
    [0.055, 0.017, 0.019],
    [0.026, 0.018, 0.021]
  ];

  const HEAD = { cx: 0, cy: 0.945, cz: 0.002, rx: 0.053, ry: 0.065, rz: 0.054 };

  /* ---------------- 网格构建 ---------------- */
  const verts = [];    // {x,y,z}
  const patches=[];
  const faces = [];    // {a,b,c,d, region, nx,ny,nz, flags}
  const edgeMap = new Map();

  function addVert(x, y, z) {
    verts.push({ x: x, y: y, z: z });
    return verts.length - 1;
  }

  function computeNormal(p0, p1, p2) {
    const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
    const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  function pushQuad(a, b, c, d, region) {
    const n = computeNormal(verts[a], verts[b], verts[c]);
    const fi = faces.length;
    faces.push({
      a: a, b: b, c: c, d: d, region: region,
      nx: n[0], ny: n[1], nz: n[2], flags: 0
    });
    // 记录四条边，稍后据此标出肌群分界
    const pairs = [[a, b], [b, c], [c, d], [d, a]];
    for (let s = 0; s < 4; s++) {
      const p = pairs[s][0], q = pairs[s][1];
      const key = (p < q ? p + '_' + q : q + '_' + p);
      let rec = edgeMap.get(key);
      if (!rec) {
        edgeMap.set(key, [{ f: fi, s: s, r: region }]);
      } else {
        rec.push({ f: fi, s: s, r: region });
      }
    }
  }

  // 相邻面属于不同肌群时，把这条边标记为分界线
  function markSeams() {
    edgeMap.forEach(function (list) {
      if (list.length < 2) return;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (list[i].r !== list[j].r) {
            faces[list[i].f].flags |= (1 << list[i].s);
            faces[list[j].f].flags |= (1 << list[j].s);
            break;
          }
        }
      }
    });
  }

  // 竖直椭圆环堆叠（躯干 / 腿）
  function buildLathe(profile, segs, centerX, regionFn) {
    patches.push({start:faces.length,cols:segs,rows:profile.length-1})
    const rows = [];
    for (let i = 0; i < profile.length; i++) {
      const p = profile[i];
      const row = [];
      for (let j = 0; j <= segs; j++) {
        const t = (j / segs) * Math.PI * 2;
        row.push(addVert(centerX + (p[3]||0) + p[1] * Math.sin(t), p[0], (p[4]||0) + p[2] * Math.cos(t)));
      }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      const yMid = (profile[i][0] + profile[i + 1][0]) / 2;
      for (let j = 0; j < segs; j++) {
        const tMid = ((j + 0.5) / segs) * Math.PI * 2;
        const region = regionFn ? regionFn(yMid, tMid) : null;
        pushQuad(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j], region);
      }
    }
  }

  // 沿任意轴线的圆管（手臂 / 脚）
  function buildTube(ax, ay, az, bx, by, bz, ra, rb, rings, segs, region) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    // 任取一个与轴不平行的参考向量，构造环平面基
    let ux = 1, uy = 0, uz = 0;
    if (Math.abs(dx) > 0.9) { ux = 0; uy = 1; uz = 0; }
    let vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    const vlen = Math.hypot(vx, vy, vz) || 1;
    vx /= vlen; vy /= vlen; vz /= vlen;
    const wx = dy * vz - dz * vy, wy = dz * vx - dx * vz, wz = dx * vy - dy * vx;

    const rows = [];
    for (let i = 0; i <= rings; i++) {
      const s = i / rings;
      const cx = ax + (bx - ax) * s;
      const cy = ay + (by - ay) * s;
      const cz = az + (bz - az) * s;
      const r = ra + (rb - ra) * s;
      const row = [];
      for (let j = 0; j <= segs; j++) {
        const t = (j / segs) * Math.PI * 2;
        const ct = Math.cos(t), st = Math.sin(t);
        row.push(addVert(
          cx + r * (vx * ct + wx * st),
          cy + r * (vy * ct + wy * st),
          cz + r * (vz * ct + wz * st)
        ));
      }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        pushQuad(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j], region);
      }
    }
  }

  // 椭球（头部）
  function buildEllipsoid(cx, cy, cz, rx, ry, rz, rings, segs) {
    const rows = [];
    for (let i = 0; i <= rings; i++) {
      const phi = (i / rings) * Math.PI;
      const sy = Math.cos(phi), sr = Math.sin(phi);
      const row = [];
      for (let j = 0; j <= segs; j++) {
        const t = (j / segs) * Math.PI * 2;
        row.push(addVert(
          cx + rx * sr * Math.sin(t),
          cy + ry * sy,
          cz + rz * sr * Math.cos(t)
        ));
      }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        pushQuad(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j], null);
      }
    }
  }

  /* 部位归属：theta=0 正前方，π/2 右侧，π 正后方 */
  function torsoRegion(y, t) {
    const front = Math.cos(t);
    if (y > 0.850) return null;                                   // 颈
    if (y > 0.790) return 'shoulder';                             // 肩带
    if (y > 0.700) return front >= 0 ? 'chest' : 'back';
    if (front >= 0) return y >= .545 ? 'abdomen' : 'thigh';
    return y > 0.620 ? 'waist' : 'hip';
  }

  // Smooth ring profiles, bottom to top for outward-facing normals.
  function sculpt(profile,segments,region){
    const rings=[]
    for(let i=0;i<profile.length-1;i++){
      const a=profile[Math.max(0,i-1)], b=profile[i], c=profile[i+1], d=profile[Math.min(i+2,profile.length-1)]
      const steps=profile===TORSO && b[0]<.81 ? 4 : 2
      for(let j=0;j<steps;j++){
        const t=j/steps
        rings.push(b.map((v,k)=>v+.5*t*(c[k]-a[k]+t*(2*a[k]-5*v+4*c[k]-d[k]+t*(3*(v-c[k])+d[k]-a[k])))))
      }
    }
    rings.push(profile.at(-1))
    // Taper the waist and hips while keeping the shoulders and neck connected.
    const slim=rings.map(([y,w,d,x=0,z=0])=>{
      const waist=Math.exp(-Math.pow((y-.625)/.15,2))
      const limb=x!==0
      const width=limb ? .966:y>.85 ? .98:1.01-.084*waist
      const offset=y<.55&&Math.abs(x)<.09 ? .95:.985
      return [y,w*width,d*(y>.85 ? .98:.984),x*offset,z]
    })
    // Smooth relief follows the mesh, including the back and side views.
    const start=verts.length
    buildLathe(slim,segments+8,0,region)
    const bell=(x,w)=>Math.exp(-(x*x)/(w*w))
    for(let j=start;j<verts.length;j++){
      const v=verts[j], x=Math.abs(v.x), y=v.y, z=v.z
      const center=Math.abs(slim[Math.floor((j-start)/(segments+9))][3])
      let relief=0
      if(!center && y<.85){
        if(z>0){
          // Paired pectorals, midline, obliques and gentle abdominal segments.
          relief=.008*bell(x-.044,.043)*bell(y-.762-.10*x,.031)
            +.0018*bell(y-.804+.16*x,.009)*bell(x-.049,.041)
            -.0025*bell(x,.014)*bell(y-.717,.11)
            -.0015*bell(y-.73-.11*x,.012)*bell(x-.045,.038)
            +.004*bell(x-.054-.17*(y-.65),.016)*bell(y-.645,.062)
          relief+=.0026*bell(y-.604,.071)*bell(x,.045)
          for(const h of [.622,.663,.703])relief+=.0037*bell(x-.023,.023)*bell(y-h,.024)
          relief-=.0018*bell(x,.009)*bell(y-.615,.01)
        }else{
          // Scapular ridges taper into the lats on either side of the spine.
          relief=.007*bell(x-.042-.38*(y-.754),.025)*bell(y-.77,.049)
            +.003*bell(x-.026+.59*(y-.807),.018)*bell(y-.807,.046)
            +.004*bell(x-.06-.26*(y-.714),.025)*bell(y-.72,.06)
            +.005*bell(x-.021,.015)*bell(y-.667,.095)
            -.005*bell(x,.015)*bell(y-.74,.11)
            +.009*bell(x-.042,.039)*bell(y-.538,.044)
            -.003*bell(x,.016)*bell(y-.532,.037)
        }
      }else if(center>.08){
        relief=.003*bell(y-.79,.033)+.004*bell(y-(z>0 ? .729:.741),.034)
      }else if(center>0){
        relief=z>0 ? .006*bell(x-center-.1*(y-.39),.021)*bell(y-.395,.068)
          :.0048*bell(y-.186,.052)*bell(x-center+.006,.019)+.004*bell(y-.407,.063)*bell(x-center,.023)
      }
      v.z+=Math.sign(z)*relief*Math.min(1,Math.abs(z)/.022)
      // Blend the lower pelvis into the upper thigh in side view.
      if(center>0 && center<.08 && y>.405){
        v.z-=.0015*bell(y-.488,.048)
      }
    }
  }
  sculpt(TORSO,48,torsoRegion)
  sculpt([[.867,.013,.022,.0,.009],[.88,.029,.04,0,.007],[.905,.041,.049,0,.004],[.94,.049,.056,0,0],[.967,.047,.052,0,0],[.988,.036,.043,0,0],[1,.019,.024,0,0],[1.004,.001,.001,0,0]].map(([y,...ring])=>[y+.016,...ring]),32,()=>null)
  const armVertices=new Set()
  for(const side of [-1,1]){
    const mirror=rows=>rows.map(([y,w,z,x,f=0])=>[y,w,z,x*side,f])
    sculpt(mirror([
      [.006,.015,.047,.057,.027],[.012,.022,.055,.057,.027],[.025,.021,.045,.057,.018],[.045,.015,.021,.057],
      [.074,.014,.016,.057],[.12,.018,.022,.056,-.001],[.155,.025,.027,.056,-.0015],[.18,.03,.030,.056,-.002],[.20,.031,.032,.055,-.003],[.222,.029,.030,.054,-.001],
      [.25,.025,.028,.052,.0005],[.28,.026,.03,.051,.003],[.31,.028,.032,.05,.003],[.37,.039,.043,.05],
      [.436,.046,.053,.05],[.465,.047,.055,.05],[.487,.048,.056,.05]
    ]),24,y=>y>.285?'thigh':'calf')
    const armStart=verts.length
    sculpt(mirror([
      [.456,.004,.006,.163,.026],[.472,.012,.014,.164,.021],[.502,.015,.021,.163,.015],
      [.53,.013,.015,.161,.009],[.573,.017,.02,.156,.004],[.62,.023,.024,.148],
      [.651,.021,.023,.143,-.004],[.68,.022,.024,.139,-.004],[.736,.027,.03,.128],
      [.77,.029,.033,.12],[.799,.032,.036,.111],[.82,.029,.032,.105],[.835,.019,.023,.098],[.84,.005,.009,.092]
    ]),24,y=>y>.774?'shoulder':'arm')
    for(let i=armStart;i<verts.length;i++)armVertices.add(verts[i])
  }

  // Match each thigh to half of the pelvis, including depth around the sides.
  const hipRim=patches[0]
  const rim=verts.slice(0,hipRim.cols+1)
  const legs=patches.filter(p=>faces[p.start].region==='calf')
  const widthAtHip=.097
  const width=Math.max(...rim.map(q=>Math.abs(q.x)))
  for(const v of verts.slice(0,(hipRim.rows+1)*(hipRim.cols+1))){
    if(v.y>.555)continue
    const t=Math.min(1,(v.y-.487)/.068)
    const fade=1-t*t*(3-2*t)
    v.x*=1+(widthAtHip/width-1)*fade
    v.y+=.009*fade*(v.x/.097)**2
  }
  for(const leg of legs){
    const first=faces[leg.start+(leg.rows-1)*leg.cols].d
    const side=Math.sign(verts[first].x)
    for(let i=0;i<=leg.cols;i++){
      const lateral=side*Math.sin(i*2*Math.PI/leg.cols)
      for(let j=0;j<=5;j++){
        const v=verts[first+i-j*(leg.cols+1)]
        const t=Math.max(0,Math.min(1,(v.y-.38)/.107))
        const blend=t*t*(3-2*t)
        const gap=.0065
        const edge=gap+(widthAtHip-gap)*(.5+.5*lateral)
        v.x+=(side*edge-v.x)*blend
        v.y+=.009*blend*(edge/widthAtHip)**2
      }
    }
  }

  // Curve the new front seam gently upward at the sides.
  for(const v of verts.slice(0,(hipRim.rows+1)*(hipRim.cols+1))){
    if(v.z>0 && v.y>.49 && v.y<.60)
      v.y+=.012*(v.x/.097)**2*Math.exp(-(((v.y-.545)/.026)**2))
  }
  // Raise the hip line while keeping the soles, head and shoulder girdle fixed.
  // Offset the arms separately to preserve natural fingertip reach.
  const landmarks = [[0,0],[.045,.045],[.28,.293],[.495,.519],
                     [.57,.593],[.65,.668],[.77,.775],[.84,.84],[1.03,1.03]]
  for (const v of verts) {
    const y=v.y
    // Ease the shoulder girdle outward and back, keeping the neck centered.
    const shoulder=Math.exp(-(((y-.808)/.068)**2))*Math.min(1,Math.abs(v.x)/.105)
    v.x*=1+.032*shoulder
    v.y+=.004*shoulder
    // Keep head and shoulders centered above the pelvis in side view.
    if (armVertices.has(v)) {
      v.z-=.022*Math.max(0,Math.min(1,(.635-y)/.175))
      v.y+=.009*Math.max(0,Math.min(1,(.84-y)/.31))
      continue
    }
    const i=landmarks.findIndex(([h])=>h>=y)
    if(i<=0)continue
    const [a,b]=landmarks[i-1], [c,d]=landmarks[i]
    v.y=b+(y-a)*(d-b)/(c-a)+.004*shoulder
  }

  // Average normals at shared positions, including the wraparound of each ring.
  const shared=new Map()
  const normals=verts.map(v=>{
    const k=[v.x,v.y,v.z].map(t=>Math.round(t*1e6)).join(',')
    if(!shared.has(k))shared.set(k,[0,0,0])
    return shared.get(k)
  })
  for(const f of faces){
    ;[f.nx,f.ny,f.nz]=computeNormal(verts[f.a],verts[f.b],verts[f.c])
    for(const i of [f.a,f.b,f.c,f.d]){
      const n=normals[i]; n[0]+=f.nx;n[1]+=f.ny;n[2]+=f.nz
    }
  }
  for(const n of shared.values()){
    const len=Math.hypot(...n)||1
    for(let j=0;j<3;j++)n[j]/=len
  }
  // Blend lighting across adjacent rings around the pelvis without moving hit areas.
  const neighbors=new Map()
  for(const f of faces){
    if(!['hip','waist','abdomen','thigh'].includes(f.region))continue
    const ids=[f.a,f.b,f.c,f.d]
    for(const id of ids){
      if(verts[id].y<.44||verts[id].y>.73)continue
      const n=normals[id]
      if(!neighbors.has(n))neighbors.set(n,new Set())
      for(const j of ids)neighbors.get(n).add(normals[j])
    }
  }
  for(let pass=0;pass<1;pass++){
    const next=new Map()
    for(const [n,list] of neighbors){
      const avg=n.map((v,k)=>v*.35+.65*Array.from(list).reduce((sum,m)=>sum+m[k],0)/list.size)
      const l=Math.hypot(...avg)||1
      next.set(n,avg.map(v=>v/l))
    }
    for(const [n,m] of next)n.splice(0,3,...m)
  }
  // Soften the central shadow where the front hip meets the upper legs.
  const softened = new Set()
  verts.forEach(({x,y,z},i)=>{
    if(z<=0 || y<.40 || y>.60 || Math.abs(x)>.065)return
    const n=normals[i]
    if(softened.has(n))return
    softened.add(n)
    const fade=.86*Math.exp(-((x/.039)**2)-(((y-.505)/.063)**2))*Math.min(1,z/.013)
    n[0]*=1-fade
    n[1]*=1-fade
    n[2]+=fade*(1-n[2])
    const length=Math.hypot(...n)||1
    for(let j=0;j<3;j++)n[j]/=length
  })
  markSeams();
  for(let i=0;i<hipRim.cols;i++){
    const face=faces[hipRim.start+i]
    if(face.region==='hip')face.flags|=1
  }

  // Merge nearby quads only during motion. Keep every region boundary.
  const movingFaces=[]
  for(const {start,cols,rows} of patches){
    const at=(r,c)=>faces[start+r*cols+c]
    const cuts=(n,step,edge)=>{
      const out=[0]
      for(let i=1;i<n;i++)if(edge(i)||i-out.at(-1)>=step)out.push(i)
      out.push(n)
      return out
    }
    const xs=cuts(cols,cols>40?3:2,i=>{
      for(let y=0;y<rows;y++)if(at(y,i).flags&8)return true
    })
    const ys=cuts(rows,rows>40?3:2,i=>{
      for(let x=0;x<cols;x++)if(at(i,x).flags&1)return true
    })
    for(let j=1;j<ys.length;j++)for(let i=1;i<xs.length;i++){
      const l=xs[i-1],r=xs[i]-1,t=ys[j-1],b=ys[j]-1
      const tl=at(t,l),tr=at(t,r),br=at(b,r),bl=at(b,l)
      const ids=[tl.a,tr.b,br.c,bl.d]
      const [nx,ny,nz]=computeNormal(verts[tl.a],verts[tr.b],verts[br.c])
      movingFaces.push({a:ids[0],b:ids[1],c:ids[2],d:ids[3],nx,ny,nz,region:tl.region,
        flags:(tl.flags&9)|(tr.flags&2)|(bl.flags&4)})
    }
  }
  const movingVerts=[...new Set(movingFaces.flatMap(f=>[f.a,f.b,f.c,f.d]))]
  const allVerts=verts.map((v,i)=>i)


  /* ---------------- 渲染器 ---------------- */
  function create(options) {
    const canvas = options.canvas;
    const ctx = canvas.getContext('2d');
    const mode = options.mode || 'picker';         // picker | heat
    const onPick = options.onPick || function () {};

    let W = 300, H = 320, dpr = 1;
    let yaw = 0, pitch = 0, anim = null;
    let velYaw = 0, dragging = false, moved = 0, lastX = 0, lastY = 0, downX = 0, downY = 0;
    let raf = 0, dirty = true;
    let selected = [];
    let heatMap = {};
    let hoverRegion = null;

    let mesh=faces,indices=allVerts;
    const nVerts = verts.length;
    const px = new Float32Array(nVerts);
    const py = new Float32Array(nVerts);
    const pz = new Float32Array(nVerts);

    const lightLevels=new Uint8Array(nVerts);
    const order = [];
    const depth = new Float32Array(faces.length);
    const faintEdges = [], activeEdges = [];

    const LIGHT = (function () {
      const v = [0, 0.62, 0.62];
      const l = Math.hypot(v[0], v[1], v[2]);
      return [v[0] / l, v[1] / l, v[2] / l];
    })();

    function regionColor(region) {
      if (!region) return mode === 'picker' ? '#eaeae3' : C_NEUTRAL;
      if (mode === 'heat') {
        const lvl = heatMap[region] || 0;
        return HEAT[Math.max(0, Math.min(4, lvl))];
      }
      if (selected.indexOf(region) !== -1) return C_SELECTED;
      if (hoverRegion === region) return C_HOVER;
      return REGION_TINT[region] || C_BASE;
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = rect.width;
      H = rect.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dirty = true;
      schedule();
    }


    const S = 0.9;      // 单位 -> 像素的基准缩放（乘 H）

    function project() {
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const scaleBase = H * S;
      const cx = W / 2;
      const cyBase = H * 0.5;

      for (const i of indices) {
        const v = verts[i];
        // 绕 Y 轴
        const x1 = v.x * cy + v.z * sy;
        const z1 = -v.x * sy + v.z * cy;
        // 绕 X 轴
        // Orthographic view: rotate around the body center, keep scale independent of depth.
        const y = v.y - 0.5;
        const y2 = y * cp - z1 * sp;
        const z2 = y * sp + z1 * cp;
        px[i] = cx + x1 * scaleBase;
        py[i] = cyBase - y2 * scaleBase;
        pz[i] = z2;
      }
    }

    function render() {
      ctx.clearRect(0, 0, W, H);
      const moving=dragging||anim||Math.abs(velYaw)>.0008
      mesh=moving?movingFaces:faces
      indices=moving?movingVerts:allVerts
      project();

      const cyr = Math.cos(yaw), syr = Math.sin(yaw);
      const cpr = Math.cos(pitch), spr = Math.sin(pitch);

      order.length = 0;
      for (let i = 0; i < mesh.length; i++) {
        const f = mesh[i];
        // 旋转法线，判断是否朝向相机
        const nx1 = f.nx * cyr + f.nz * syr;
        const nz1 = -f.nx * syr + f.nz * cyr;
        const nz2 = f.ny * spr + nz1 * cpr;
        if (nz2 <= 0.02) continue;
        depth[i] = (pz[f.a] + pz[f.b] + pz[f.c] + pz[f.d]) * 0.25;
        order.push(i);
      }
      order.sort(function (a, b) { return depth[a] - depth[b]; });

      const lineW = Math.max(0.55, H * 0.0018);
      const lx=LIGHT[0]*cyr+(LIGHT[1]*spr-LIGHT[2]*cpr)*syr
      const ly=LIGHT[1]*cpr+LIGHT[2]*spr
      const lz=LIGHT[0]*syr+(LIGHT[2]*cpr-LIGHT[1]*spr)*cyr
      for(const i of indices){
        const n=normals[i],dot=n[0]*lx+n[1]*ly+n[2]*lz
        lightLevels[i]=Math.round((.38+.62*Math.max(0,dot))*(SHADES-1))
      }
      faintEdges.length = activeEdges.length = 0;
      for (let k = 0; k < order.length; k++) {
        const f = mesh[order[k]];
        const table=buildShadeTable(regionColor(f.region))
        const a=lightLevels[f.a],b=lightLevels[f.b],c=lightLevels[f.c],d=lightLevels[f.d]
        let paint=table[(a+b+c+d+2)>>2]
        const u=Math.abs(a-c)>Math.abs(b-d)?f.a:f.b
        const v=u===f.a?f.c:f.d
        if(Math.abs(lightLevels[u]-lightLevels[v])>3 && !dragging && !anim && Math.abs(velYaw)<=.0008){
          paint=ctx.createLinearGradient(px[u],py[u],px[v],py[v])
          paint.addColorStop(0,table[lightLevels[u]])
          paint.addColorStop(1,table[lightLevels[v]])
        }
        ctx.fillStyle=ctx.strokeStyle=paint
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.moveTo(px[f.a], py[f.a]);
        ctx.lineTo(px[f.b], py[f.b]);
        ctx.lineTo(px[f.c], py[f.c]);
        ctx.lineTo(px[f.d], py[f.d]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (f.flags) {
          const seamBuf = mode==="heat" || selected.includes(f.region) || hoverRegion===f.region ? activeEdges : faintEdges;
          if (f.flags & 1) seamBuf.push(px[f.a], py[f.a], px[f.b], py[f.b]);
          if (f.flags & 2) seamBuf.push(px[f.b], py[f.b], px[f.c], py[f.c]);
          if (f.flags & 4) seamBuf.push(px[f.c], py[f.c], px[f.d], py[f.d]);
          if (f.flags & 8) seamBuf.push(px[f.d], py[f.d], px[f.a], py[f.a]);
        }
      }

      // 肌群分界线（最后一次描边，避免被后续面片盖住）
      for(const seamBuf of [faintEdges, activeEdges]) {
        if(!seamBuf.length)continue;
        const faint=seamBuf===faintEdges;
        ctx.strokeStyle = faint ? 'rgba(255,255,252,0.36)' : C_SEAM;
        ctx.lineWidth = faint ? .85 : Math.max(1, H * 0.0026);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < seamBuf.length; i += 4) {
          ctx.moveTo(seamBuf[i], seamBuf[i + 1]);
          ctx.lineTo(seamBuf[i + 2], seamBuf[i + 3]);
        }
        ctx.stroke();
        ctx.lineCap = 'butt';
      }

      // 脚下柔影，增强落地感
      const shadow = ctx.createRadialGradient(W / 2, H * 0.955, 0, W / 2, H * 0.955, W * 0.34);
      shadow.addColorStop(0, 'rgba(38,58,45,0.16)');
      shadow.addColorStop(1, 'rgba(38,58,45,0)');
      ctx.fillStyle = shadow;
      ctx.beginPath();
      ctx.ellipse(W / 2, H * 0.955, W * 0.30, H * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    function frame(now) {
      raf = 0;
      let needMore = false;
      const t = typeof now === 'number' ? now : performance.now();

      if (anim) {
        const p = Math.min(1, (t - anim.t0) / anim.dur);
        const e = 1 - Math.pow(1 - p, 3);            // easeOutCubic
        yaw = anim.from + (anim.to - anim.from) * e;
        pitch = anim.fp + (anim.tp - anim.fp) * e;
        dirty = true;
        if (p >= 1) { yaw = Math.cos(anim.to)<0 ? Math.PI : 0; pitch=0; anim = null; velYaw = 0; }
        else needMore = true;
      } else if (!dragging && Math.abs(velYaw) > 0.0008) {
        yaw += velYaw;
        velYaw *= 0.94;
        dirty = true;
        needMore = true;
      }

      if (dirty || needMore) {
        render();
        dirty = false;
        syncTabs();
      }
      if (needMore) schedule();
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function syncTabs() {
      if (!options.tabs) return;
      const norm = ((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const front = Math.min(Math.abs(norm), Math.abs(norm - Math.PI * 2));
      const back = Math.abs(norm - Math.PI);
      let view = null;
      if (front < 0.35) view = 'front';
      else if (back < 0.35) view = 'back';
      options.tabs.forEach(function (btn) {
        btn.classList.toggle('is-active', btn.dataset.view === view);
        btn.setAttribute('aria-pressed', btn.dataset.view === view ? 'true' : 'false');
      });
    }

    /* -------- 命中检测：从近到远找第一个包含该点的面 -------- */
    function pointInQuad(mx, my, f) {
      const xs = [px[f.a], px[f.b], px[f.c], px[f.d]];
      const ys = [py[f.a], py[f.b], py[f.c], py[f.d]];
      let inside = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        if (((ys[i] > my) !== (ys[j] > my)) &&
            (mx < (xs[j] - xs[i]) * (my - ys[i]) / (ys[j] - ys[i]) + xs[i])) {
          inside = !inside;
        }
      }
      return inside;
    }

    function pickAt(mx, my) {
      for (let k = order.length - 1; k >= 0; k--) {
        const f = mesh[order[k]];
        if (!f.region) continue;
        if (pointInQuad(mx, my, f)) return f.region;
      }
      return null;
    }

    /* -------- 指针交互 -------- */
    function localPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      dragging = true;
      moved = 0;
      velYaw = 0;
      anim = null;
      const p = localPoint(e);
      lastX = e.clientX; downX = p.x;
      lastY = e.clientY; downY = p.y;
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件无真实指针时忽略 */ }
      }
      schedule();
    });

    canvas.addEventListener('pointermove', function (e) {
      const p = dragging ? {x:e.clientX,y:e.clientY} : localPoint(e);
      if (dragging) {
        const dx = p.x - lastX;
        const dy = p.y - lastY;
        lastX = p.x;
        lastY = p.y;
        moved += Math.abs(dx) + Math.abs(dy);
        yaw += dx * 0.011;
        velYaw = dx * 0.011 * 0.55;
        if(Math.abs(dy)>Math.abs(dx))pitch += dy * 0.003;
        pitch = Math.max(-0.42, Math.min(0.55, pitch));
        dirty = true;
        schedule();
      } else if (mode === 'picker') {
        const hit = pickAt(p.x, p.y);
        const hoverTarget = hit;
        if (hoverTarget !== hoverRegion) {
          hoverRegion = hoverTarget;
          canvas.style.cursor = hit ? 'pointer' : 'grab';
          dirty = true;
          schedule();
        }
      }
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false; dirty=true;
      if (moved < 9 && e) {
        const p = localPoint(e);
        const hit = pickAt(p.x, p.y);
        if (hit) {
          velYaw = 0;
          onPick(hit);
        }
      }
      schedule();
    }

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', function () { dragging = false; velYaw = 0; dirty=true; schedule(); });
    canvas.addEventListener('pointerleave', function () {
      if (hoverRegion) { hoverRegion = null; dirty = true; schedule(); }
    });
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';

    canvas.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        yaw += (e.key === 'ArrowLeft' ? -1 : 1) * 0.22;
        dirty = true;
        schedule();
      }
    });

    /* -------- 对外 API -------- */
    const api = {
      setSelected: function (keys) {
        selected = Array.isArray(keys) ? keys.slice() : [];
        dirty = true;
        schedule();
      },
      setHeat: function (map) {
        heatMap = map || {};
        dirty = true;
        schedule();
      },
      setView: function (view) {
        const norm = ((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        // 就近旋转，避免绕远路
        const to = view === 'back'
          ? (norm < Math.PI ? Math.PI : -Math.PI)
          : (norm > Math.PI ? Math.PI * 2 : 0);
        anim = { from: yaw, to: to, fp: pitch, tp: 0, t0: performance.now(), dur: 480 };
        velYaw = 0;
        dirty = true;
        schedule();
      },
      resize: resize,
      refresh: function () { dirty = true; schedule(); }
    };

    resize();
    return api;
  }

  window.Body3D = { create: create };
})();

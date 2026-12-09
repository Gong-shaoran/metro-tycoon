/* ============================================================
   地铁大亨 · 共享地形模块 terrain.js
   游戏与「种子预览」工具共用同一套确定性地图生成算法，
   保证同一个种子在两处得到完全一致的地形。
   ============================================================ */
(function(global){
  'use strict';

  const MAP_W = 48, MAP_H = 32, TILE = 36;
  const SEED_MAX = 99999999;

  const ZONE_COLORS = {
    residential: { ground:'#1b2f4a', building:'#3b82f6' },
    commercial:  { ground:'#3a321c', building:'#fbbf24' },
    industrial:  { ground:'#332745', building:'#a78bfa' },
    park:        { ground:'#123d2a', building:'#22c55e' },
    water:       { ground:'#082f49', building:'#0ea5e9' },
    mountain:    { ground:'#3d3a35', building:'#9ca3af' },
    sea:         { ground:'#06263f', building:'#0284c7' },
    beach:       { ground:'#8a7147', building:'#f0d9a8' },
  };
  const ZONE_NAMES = {
    residential:'住宅区', commercial:'商业区', industrial:'工业区',
    park:'公园', water:'水域', mountain:'山区',
    sea:'海域', beach:'沙滩'
  };
  const BUILDABLE = t => t!=='water' && t!=='park' && t!=='mountain' && t!=='sea' && t!=='beach';

  function mulberry32(a){
    return function(){
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // ---------- 河流网络：主干 + 支流，宽度沿程变化 ----------
  function makeRiver(pts, base, rng, junction){
    const phase = rng()*6.283;
    const widths = pts.map((p,i)=>
      Math.max(0.28, base*(0.72 + 0.42*rng() + 0.28*Math.sin(i*0.55+phase)))
    );
    if(junction){
      widths[0]=Math.max(widths[0],0.95);
      if(widths[1]!==undefined) widths[1]=Math.max(widths[1],0.8);
    }
    // 预计算每段的包围盒与宽度，避免逐格重复判断
    const segs=[];
    for(let i=0;i<pts.length-1;i++){
      const a=pts[i], b=pts[i+1], w=(widths[i]+widths[i+1])/2;
      segs.push({
        ax:a.x, ay:a.y, dx:b.x-a.x, dy:b.y-a.y, w,
        minX:Math.min(a.x,b.x)-w, maxX:Math.max(a.x,b.x)+w,
        minY:Math.min(a.y,b.y)-w, maxY:Math.max(a.y,b.y)+w
      });
    }
    return { pts, widths, segs };
  }

  function buildRivers(rng, W, H){
    const rivers = [];
    const ratio = (W*H)/(MAP_W*MAP_H);
    const mainCount = ratio>=3 ? 1+Math.floor(rng()*3) : 1;
    for(let m=0;m<mainCount;m++){
      const horizontal = rng()<0.35;
      const main=[];
      if(!horizontal){
        let cx=W*(0.18+0.64*rng());
        for(let y=0;y<H;y++){
          cx += (rng()-0.5)*1.1;
          cx = Math.max(2, Math.min(W-3, cx));
          main.push({x:cx, y});
        }
      }else{
        let cy=H*(0.18+0.64*rng());
        for(let x=0;x<W;x++){
          cy += (rng()-0.5)*1.1;
          cy = Math.max(2, Math.min(H-3, cy));
          main.push({x, y:cy});
        }
      }
      rivers.push(makeRiver(main, 0.85+rng()*0.55, rng));
      // 每条主干带 1–4 条支流，大地图更多
      const tribCount = 1+Math.floor(rng()*3)+(ratio>=3?1:0);
      for(let i=0;i<tribCount;i++){
        const idx = 2+Math.floor(rng()*Math.max(1, main.length-4));
        const j = main[Math.min(idx, main.length-1)];
        const dir = rng()<0.5 ? -1 : 1;
        let cx=j.x, cy=j.y;
        const t=[{x:cx, y:cy}];
        const maxSteps = horizontal ? Math.floor(H*0.7) : Math.floor(W*0.7);
        const steps = Math.min(maxSteps, 5+Math.floor(rng()*Math.max(9,(horizontal?H:W)/3)));
        for(let k=0;k<steps;k++){
          if(horizontal){ cy += dir*(0.7+rng()*0.6); cx += (rng()-0.45)*0.8; }
          else { cx += dir*(0.7+rng()*0.6); cy += (rng()-0.45)*0.8; }
          if(cx<0 || cx>=W || cy<0 || cy>=H) break;
          t.push({x:cx, y:cy});
        }
        if(t.length>1) rivers.push(makeRiver(t, 0.4+rng()*0.45, rng, true));
      }
    }
    return rivers;
  }

  function distToSegment(px,py,a,b){
    const dx=b.x-a.x, dy=b.y-a.y;
    const l2=dx*dx+dy*dy;
    if(l2===0) return Math.hypot(px-a.x, py-a.y);
    let t=((px-a.x)*dx+(py-a.y)*dy)/l2;
    t=Math.max(0, Math.min(1, t));
    return Math.hypot(px-(a.x+t*dx), py-(a.y+t*dy));
  }

  function isRiverTile(x,y,rivers){
    for(const r of rivers){
      for(const s of r.segs){
        if(x<s.minX || x>s.maxX || y<s.minY || y>s.maxY) continue;
        if(distToSegment(x,y,{x:s.ax,y:s.ay},{x:s.ax+s.dx,y:s.ay+s.dy})<=s.w) return true;
      }
    }
    return false;
  }

  // ---------- 海岛地形：外圈海域 + 内侧沙滩 ----------
  // 低频平滑噪声，让海岸线呈现海湾与岬角，而不是规整的矩形
  function noiseField(rng, W, H, cell){
    const gw=Math.ceil(W/cell)+2, gh=Math.ceil(H/cell)+2;
    const vals=new Float32Array(gw*gh);
    for(let i=0;i<vals.length;i++) vals[i]=rng()*2-1;
    const smooth=t=>t*t*(3-2*t);
    return (x,y)=>{
      const gx=x/cell, gy=y/cell;
      const x0=Math.floor(gx), y0=Math.floor(gy);
      const tx=smooth(gx-x0), ty=smooth(gy-y0);
      const a=vals[y0*gw+x0]*(1-tx)+vals[y0*gw+x0+1]*tx;
      const b=vals[(y0+1)*gw+x0]*(1-tx)+vals[(y0+1)*gw+x0+1]*tx;
      return a*(1-ty)+b*ty;
    };
  }

  function buildIslandMasks(rng, W, H){
    const n=W*H;
    const sea=new Uint8Array(n), beach=new Uint8Array(n);
    const baseSea=2+Math.floor(rng()*5);      // 2–6 格
    const baseBeach=1+Math.floor(rng()*3);    // 1–3 格
    const coast=noiseField(rng,W,H,Math.max(5,Math.round(Math.min(W,H)/5)));
    const detail=noiseField(rng,W,H,3);
    const shore=noiseField(rng,W,H,Math.max(4,Math.round(Math.min(W,H)/7)));
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      const i=y*W+x;
      const edge=Math.min(x+0.5, W-x-0.5, y+0.5, H-y-0.5);
      const seaW=Math.max(2,Math.min(6, baseSea+coast(x,y)*1.9+detail(x,y)*0.7));
      if(edge<=seaW){ sea[i]=1; continue; }
      const beachW=Math.max(1,Math.min(3, baseBeach+shore(x,y)*1.1+detail(x,y)*0.5));
      if(edge-seaW<=beachW) beach[i]=1;
    }
    // 补齐沙滩带：噪声会让海岸宽度起伏，可能出现陆地直接紧贴海域的缺口。
    // 凡是与海域相邻的非海域格子都补成沙滩，确保沙滩外围只有海域。
    const patch=new Uint8Array(n);
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      const i=y*W+x;
      if(sea[i]||beach[i]) continue;
      let nearSea=false;
      for(let dy=-1;dy<=1&&!nearSea;dy++) for(let dx=-1;dx<=1;dx++){
        if(!dx&&!dy) continue;
        const nx=x+dx, ny=y+dy;
        if(nx<0||ny<0||nx>=W||ny>=H) continue;
        if(sea[ny*W+nx]){ nearSea=true; break; }
      }
      if(nearSea) patch[i]=1;
    }
    for(let i=0;i<n;i++) if(patch[i]) beach[i]=1;
    // 沙滩外围一律保持为海域：不生成离岸礁石等任何陆地地形
    return { sea, beach };
  }

  // 生成一个种子对应的地块；可传入模组扩展后的宽高与模组选项
  function generateTiles(seed, W, H, opts){
    W = Math.max(8, Math.floor(W||MAP_W));
    H = Math.max(8, Math.floor(H||MAP_H));
    const islandMasks = (opts && opts.island) ? buildIslandMasks(mulberry32((seed^0x5f3a7c1d)>>>0), W, H) : null;
    const tiles = [];
    const rng = mulberry32(seed);
    const pickR = arr => arr[Math.floor(rng()*arr.length)];
    const areaRatio = (W*H)/(MAP_W*MAP_H);
    const centers = [];
    const centerCount = Math.max(18, Math.round(18*areaRatio));
    for(let i=0;i<centerCount;i++){
      centers.push({
        x: rng()*W, y: rng()*H,
        type: pickR(['residential','residential','residential','residential','commercial','commercial','industrial'])
      });
    }
    const peaks = [];
    const peakCount = Math.max(4, Math.round((4+Math.floor(rng()*3))*areaRatio*0.6));
    for(let i=0;i<peakCount;i++){
      peaks.push({ x:rng()*W, y:rng()*H, r:2+rng()*3 });
    }
    const rivers = buildRivers(rng, W, H);
    for(let y=0;y<H;y++){
      for(let x=0;x<W;x++){
        let type;
        const isWater = isRiverTile(x,y,rivers);
        const wobble = Math.sin(x*0.85+y*0.55)*0.9 + Math.cos(x*0.35-y*0.7)*0.6;
        let mountain = false;
        if(!isWater){
          for(const p of peaks){
            if(Math.hypot(x-p.x, y-p.y) < p.r + wobble){ mountain=true; break; }
          }
        }
        if(isWater){
          type = 'water';
        } else if(mountain){
          type = 'mountain';
        } else {
          let best = Infinity, bt = 'residential';
          for(const c of centers){
            const d = (x-c.x)**2 + (y-c.y)**2;
            if(d < best){ best = d; bt = c.type; }
          }
          if(rng() < 0.09) bt = pickR(['residential','commercial','industrial','park']);
          type = bt;
        }
        if(islandMasks){
          const i=y*W+x;
          if(islandMasks.sea[i]) type='sea';
          else if(islandMasks.beach[i]) type=isWater?'water':'beach';
        }
        const size = BUILDABLE(type) ? 1 + Math.floor(rng()*9) : 0;
        tiles.push({ type, size, acc:0, stationId:null });
      }
    }
    return tiles;
  }

  // 把地块绘制到 ctx（画布尺寸应为 W*TILE × H*TILE）
  function drawTerrain(ctx, tiles, W, H){
    W = Math.max(8, Math.floor(W||MAP_W));
    H = Math.max(8, Math.floor(H||MAP_H));
    for(let y=0;y<H;y++) for(let x=0;x<W;x++){
      const t = tiles[y*W+x];
      const col = ZONE_COLORS[t.type];
      const px = x*TILE, py = y*TILE;
      ctx.fillStyle = col.ground;
      ctx.fillRect(px,py,TILE,TILE);
      ctx.strokeStyle = 'rgba(255,255,255,.035)';
      ctx.strokeRect(px+.5,py+.5,TILE-1,TILE-1);
      if(t.type==='water' || t.type==='sea'){
        ctx.strokeStyle=t.type==='sea'?'rgba(125,211,252,.15)':'rgba(125,211,252,.20)';
        ctx.lineWidth=1;
        const ph=((x*7+y*11)%5)*0.6;
        for(let k=0;k<2;k++){
          ctx.beginPath();
          ctx.moveTo(px+4, py+12+k*11);
          ctx.quadraticCurveTo(px+TILE/2, py+8+k*11+ph, px+TILE-4, py+12+k*11);
          ctx.stroke();
        }
      } else if(t.type==='beach'){
        ctx.fillStyle='rgba(255,236,180,.35)';
        for(let k=0;k<3;k++){
          const sx=px+7+((x*13+k*9)%20), sy=py+8+((y*11+k*7)%20);
          ctx.fillRect(sx,sy,2,2);
        }
      } else if(t.type==='park'){
        ctx.fillStyle='rgba(34,197,94,.45)';
        ctx.beginPath(); ctx.arc(px+12,py+14,4,0,7); ctx.fill();
        ctx.beginPath(); ctx.arc(px+25,py+24,3,0,7); ctx.fill();
      } else if(t.type==='mountain'){
        ctx.fillStyle='rgba(148,163,184,.65)';
        ctx.beginPath();
        ctx.moveTo(px+4,py+TILE-5); ctx.lineTo(px+TILE/2,py+7); ctx.lineTo(px+TILE-4,py+TILE-5);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle='rgba(241,245,249,.7)';
        ctx.beginPath();
        ctx.moveTo(px+TILE/2,py+7); ctx.lineTo(px+TILE/2+6,py+17); ctx.lineTo(px+TILE/2-6,py+17);
        ctx.closePath(); ctx.fill();
      } else if(t.size>0){
        const sz = 8 + t.size*1.7;
        ctx.fillStyle = col.building;
        ctx.globalAlpha = 0.45 + t.size*0.045;
        ctx.fillRect(px+(TILE-sz)/2, py+(TILE-sz)/2, sz, sz);
        ctx.globalAlpha = 1;
        ctx.strokeStyle='rgba(255,255,255,.12)';
        ctx.strokeRect(px+(TILE-sz)/2, py+(TILE-sz)/2, sz, sz);
      }
    }
  }

  function signature(tiles){
    return tiles.map(t=>t.type[0]+t.size).join('');
  }

  // ---------- 模组可覆盖的地形显示参数 ----------
  const BASE_ZONE_COLORS = JSON.parse(JSON.stringify(ZONE_COLORS));
  const BASE_ZONE_NAMES = {...ZONE_NAMES};
  function resetParams(){
    for(const k in ZONE_COLORS) ZONE_COLORS[k] = {...BASE_ZONE_COLORS[k]};
    for(const k in ZONE_NAMES) ZONE_NAMES[k] = BASE_ZONE_NAMES[k];
  }
  function applyParams(params){
    if(!params || typeof params!=='object') return;
    if(params.zoneColors && typeof params.zoneColors==='object'){
      for(const [k,v] of Object.entries(params.zoneColors)){
        if(ZONE_COLORS[k] && v && typeof v==='object') Object.assign(ZONE_COLORS[k], v);
      }
    }
    if(params.zoneNames && typeof params.zoneNames==='object'){
      for(const [k,v] of Object.entries(params.zoneNames)){
        if(k in ZONE_NAMES) ZONE_NAMES[k]=String(v);
      }
    }
  }

  global.TERRAIN = {
    MAP_W, MAP_H, TILE, SEED_MAX, ZONE_COLORS, ZONE_NAMES,
    BUILDABLE, mulberry32, generateTiles, drawTerrain, signature,
    resetParams, applyParams
  };
})(window);

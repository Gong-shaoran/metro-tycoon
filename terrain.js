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
  };
  const ZONE_NAMES = {
    residential:'住宅区', commercial:'商业区', industrial:'工业区',
    park:'公园', water:'水域', mountain:'山区'
  };
  const BUILDABLE = t => t!=='water' && t!=='park' && t!=='mountain';

  function mulberry32(a){
    return function(){
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // ---------- 河流网络：主干 + 支流，宽度沿程变化 ----------
  function makeRiver(pts, base, rng){
    const phase = rng()*6.283;
    const widths = pts.map((p,i)=>
      Math.max(0.28, base*(0.72 + 0.42*rng() + 0.28*Math.sin(i*0.55+phase)))
    );
    return { pts, widths };
  }

  function buildRivers(rng){
    const rivers = [];
    // 主干：自北向南蜿蜒
    let x = MAP_W*0.3 + rng()*MAP_W*0.4;
    const main = [];
    for(let y=0;y<MAP_H;y++){
      x += (rng()-0.5)*1.1;
      x = Math.max(2, Math.min(MAP_W-3, x));
      main.push({x, y});
    }
    rivers.push(makeRiver(main, 0.85+rng()*0.55, rng));
    // 支流：从主干向两侧分出
    const count = 2 + Math.floor(rng()*3);
    for(let i=0;i<count;i++){
      const jy = 2 + Math.floor(rng()*(MAP_H-4));
      const dir = rng()<0.5 ? -1 : 1;
      let cx = main[jy].x, cy = jy;
      const pts = [{x:cx, y:cy}];
      const steps = 5 + Math.floor(rng()*9);
      for(let k=0;k<steps;k++){
        cx += dir*(0.7+rng()*0.6);
        cy += (rng()-0.45)*0.8;
        if(cx<0 || cx>=MAP_W || cy<0 || cy>=MAP_H) break;
        pts.push({x:cx, y:cy});
      }
      if(pts.length>1) rivers.push(makeRiver(pts, 0.4+rng()*0.45, rng));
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
      for(let i=0;i<r.pts.length-1;i++){
        const d=distToSegment(x,y,r.pts[i],r.pts[i+1]);
        const w=(r.widths[i]+r.widths[i+1])/2;
        if(d<=w) return true;
      }
    }
    return false;
  }

  // 生成一个种子对应的 1536 个地块
  function generateTiles(seed){
    const tiles = [];
    const rng = mulberry32(seed);
    const pickR = arr => arr[Math.floor(rng()*arr.length)];
    const centers = [];
    for(let i=0;i<18;i++){
      centers.push({
        x: rng()*MAP_W, y: rng()*MAP_H,
        type: pickR(['residential','residential','residential','residential','commercial','commercial','industrial'])
      });
    }
    const peaks = [];
    const peakCount = 4 + Math.floor(rng()*3);
    for(let i=0;i<peakCount;i++){
      peaks.push({ x:rng()*MAP_W, y:rng()*MAP_H, r:2+rng()*3 });
    }
    const rivers = buildRivers(rng);
    for(let y=0;y<MAP_H;y++){
      for(let x=0;x<MAP_W;x++){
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
        const size = BUILDABLE(type) ? 1 + Math.floor(rng()*9) : 0;
        tiles.push({ type, size, acc:0, stationId:null });
      }
    }
    return tiles;
  }

  // 把地块绘制到 ctx（画布尺寸应为 MAP_W*TILE × MAP_H*TILE）
  function drawTerrain(ctx, tiles){
    for(let y=0;y<MAP_H;y++) for(let x=0;x<MAP_W;x++){
      const t = tiles[y*MAP_W+x];
      const col = ZONE_COLORS[t.type];
      const px = x*TILE, py = y*TILE;
      ctx.fillStyle = col.ground;
      ctx.fillRect(px,py,TILE,TILE);
      ctx.strokeStyle = 'rgba(255,255,255,.035)';
      ctx.strokeRect(px+.5,py+.5,TILE-1,TILE-1);
      if(t.type==='water'){
        ctx.strokeStyle='rgba(125,211,252,.20)'; ctx.lineWidth=1;
        for(let k=0;k<2;k++){
          ctx.beginPath();
          ctx.moveTo(px+4, py+12+k*11);
          ctx.quadraticCurveTo(px+TILE/2, py+8+k*11, px+TILE-4, py+12+k*11);
          ctx.stroke();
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

  global.TERRAIN = {
    MAP_W, MAP_H, TILE, SEED_MAX, ZONE_COLORS, ZONE_NAMES,
    BUILDABLE, mulberry32, generateTiles, drawTerrain, signature
  };
})(window);

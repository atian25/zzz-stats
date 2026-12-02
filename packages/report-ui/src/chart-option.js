import { visibleIndices, tierOf, barsOfTag, runsOfHits } from "./logic.js";

const rgba = (hex, alpha) => {
 const h = String(hex || "#16161a").replace("#", "");
 const n = parseInt(h.length === 3 ? [...h].map(c => c+c).join("") : h, 16);
 return `rgba(${(n >> 16)&255},${(n >> 8)&255},${n&255},${alpha})`;
};

/** Fixed axes, original cumulative rate samples and custom pixel renderers from the report design. */
export function buildOption({ report: R, chart: c, majors = new Set(R.versionFilters ?? []), hoverTag = null, fontFamily = "sans-serif" }) {
    const CFG = R.config;
    const COLORS = CFG.colors;
    const iconOf = (key) => R.icons?.[key] || "";
    const lineHighlight = hoverTag?.highlight === "line";
    const DIM_FILL = rgba(COLORS.barDim, 0.7);
    const LIFT_FILL = rgba(COLORS.barLift, 0.1);
    if (!c) return null;
    const all = c.rounds;
    const perUp = c.perUp;

    const idxs = visibleIndices(c, majors, R.versionFilters);
    const rounds = idxs.map((i) => all[i]);
    const tiers = rounds.map((r) => tierOf(r, perUp, CFG));


    const xLabels = new Array(rounds.length).fill('');
    const groups = [];
    let cursor = 0;
    while (cursor < rounds.length) {
      const version = rounds[cursor].version;
      let end = cursor;
      while (end + 1 < rounds.length && rounds[end + 1].version === version) end += 1;
      groups.push({ version, from: cursor, to: end });
      cursor = end + 1;
    }
    // 堆叠柱：下段 = off（歪掉的抽数），上段 = up（含十连副金）
    const offData = rounds.map((r, i) => ({
      value: r.off,
      itemStyle: { color: COLORS[tiers[i]].off },
      label: { show: r.off >= CFG.numbers.segmentLabelMin, color: '#fff' },
    }));

    const upData = rounds.map((r, i) => {
      const side = r.side.reduce((s, x) => s + x.count, 0);
      return {
        value: r.up + side,
        itemStyle: { color: COLORS[tiers[i]].top },
        label: { show: r.up >= CFG.numbers.segmentLabelMin, color: '#fff' },
      };
    });

    const ICON = 22;
    const ICON_STEP = 23;
    const LABEL_LINE = 18;   // 给总抽数留出的一行高度
    const avatarItems = [];
    rounds.forEach((r, i) => {
      // avatarKey 是构建时算的图标 hash，iconOf() 从 R.icons 取出 data URL（不再依赖 assets 目录）
      const stack = [...r.losts.map((x) => iconOf(x.avatarKey)), iconOf(r.avatarKey), ...r.side.map((x) => iconOf(x.avatarKey))].filter(Boolean);
      stack.forEach((src, layer) => {
        avatarItems.push({
          value: [i, r.total],
          symbol: `image://${src}`,
          symbolSize: ICON,
          // 第一层要抬到「总抽数那一行」之上
          symbolOffset: [0, -(LABEL_LINE + ICON / 2 + 8 + layer * ICON_STEP)],
        });
      });
    });

    const pullsMaxByChannel = CFG.numbers.axisPullsMax ?? {};
    const axisMax = pullsMaxByChannel[c.key]
      ?? Math.ceil((Math.max(...rounds.map((r) => r.total), 1) + 18) / 30) * 30;

    // Pick the original cumulative values; version filtering never recalculates win rate.
    const wins = idxs.map(i => c.winRate[i]);
    const winPeak = Math.max(0, ...wins);
    const winMax = CFG.numbers.axisWinRateMax
      ?? Math.min(100, Math.max(10, Math.ceil((winPeak + 10) / 10) * 10));

    const winMin = 0;

    const option = {
      animation: false,
      backgroundColor: 'transparent',
      textStyle: { fontFamily: fontFamily },

      grid: { left: 46, right: 48, top: 40, bottom: 30, containLabel: false },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: '#3a3a45' } },

        axisTick: {
          show: true,
          interval: 0,
          length: 3,
          lineStyle: { color: '#3a3a45' },
        },
        axisLabel: {

          show: false,
        },
      },
      yAxis: [
        {
          type: 'value',
          max: axisMax,
          splitLine: { lineStyle: { color: '#26262e' } },
          axisLabel: { color: '#6c6c78', fontSize: 10.5 },
        },
        {
          type: 'value',
          min: winMin,
          max: winMax,
          splitLine: { show: false },
          axisLabel: { color: '#6c6c78', fontSize: 10.5, formatter: '{value}%' },
        },
      ],
      tooltip: { trigger: 'axis', showContent: false, axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } } },
      series: [
        {
          name: 'off',
          type: 'bar',
          stack: 'cost',

          z: 2,

          barWidth: '46%',
          barMaxWidth: CFG.numbers.barMaxWidth,
          data: offData,
          label: { position: 'inside', fontSize: 10, fontFamily: 'DM Mono, monospace' },
          emphasis: { itemStyle: { borderColor: '#fff', borderWidth: 1, shadowBlur: 8, shadowColor: 'rgba(245,192,74,0.35)' } },
        },
        {
          name: 'up',
          type: 'bar',
          stack: 'cost',
          // 与 off 段同宽：同一根柱的两段宽度不一致会错位成阶梯形
          barMaxWidth: CFG.numbers.barMaxWidth,
          data: upData,
          // 与 off 同层：同一根柱的两段必须在同一层，否则半根柱会被蒙层盖住半根不盖
          z: 2,
          label: { position: 'inside', fontSize: 10, fontFamily: 'DM Mono, monospace' },
          emphasis: { itemStyle: { borderColor: '#fff', borderWidth: 1, shadowBlur: 8, shadowColor: 'rgba(245,192,74,0.35)' } },
        },
        {
          // 柱顶总成本：透明散点只为挂 label，不参与视觉。
          // 位置紧贴柱顶（在头像栈之下），不随头像层数变化——读者先看数、再看是谁。
          name: 'total',
          type: 'scatter',
          data: rounds.map((r, i) => ({
            value: [i, r.total],
            symbolOffset: [0, -LABEL_LINE / 2 + 1],
          })),
          symbolSize: 1,
          itemStyle: { color: 'transparent', borderWidth: 0 },
          label: {
            show: true,
            position: 'top',
            distance: 1,
            color: '#e8e8ee',
            fontSize: 11,
            fontFamily: 'DM Mono, monospace',
          },
          z: 3,
          tooltip: { show: false },
        },
        {
          name: 'avatar',
          type: 'scatter',
          data: avatarItems,
          itemStyle: { borderWidth: 0 },
          z: 4,
          tooltip: { show: false },
        },
        {
          name: 'winRate',

          type: 'custom',
          yAxisIndex: 1,
          data: wins.map((v, i) => [i, v]),
          clip: false,

          z: 2.6,
          tooltip: { show: false },
          renderItem: (params, api) => {
            const i = params.dataIndex;
            const v1 = wins[i];
            if (v1 == null) return null;

            const tiers = CFG.numbers.winRateTiers ?? [
              { max: 35, key: 'unlucky' },
              { max: 50, key: 'shrodinger' },
              { max: null, key: 'lucky' },
            ];
            const TIER_COLOR = {
              unlucky: COLORS.winRateUnlucky,
              shrodinger: COLORS.winRateSchrodinger,
              lucky: COLORS.winRateLucky,
            };
            // 落档：第一个 max 还没到头（或 max 为 null）的档
            const colorOf = (v) => {
              const hit = tiers.find((t) => t.max == null || v < t.max) ?? tiers[tiers.length - 1];
              return TIER_COLOR[hit.key] ?? COLORS.winRateSchrodinger;
            };
            const a = api.coord([i, v1]);
            const children = [];



            const HALO = COLORS.winRateHalo;
            const HALO_W = 4.6;
            const LINE_W = lineHighlight ? 2.2 : 1.4;
            if (i + 1 < wins.length && wins[i + 1] != null) {
              const v2 = wins[i + 1];
              const b = api.coord([i + 1, v2]);
              if (HALO) {
                children.push({
                  type: 'line',
                  shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] },
                  style: { stroke: HALO, lineWidth: HALO_W, lineCap: 'round' },
                });
              }
              children.push({
                type: 'line',
                shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] },
                style: { stroke: colorOf(Math.max(v1, v2)), lineWidth: LINE_W, lineCap: 'round' },
              });
            }
            // 圆点：同样两遍。描边圆的半径要比线宽半径大 1.6，才盖得住线头
            if (HALO) {
              children.push({
                type: 'circle',
                shape: { cx: a[0], cy: a[1], r: 4.2 },
                style: { fill: HALO },
              });
            }
            children.push({
              type: 'circle',
              shape: { cx: a[0], cy: a[1], r: 2.6 },
              style: { fill: colorOf(v1) },
            });
            return { type: 'group', children };
          },
        },
        {

          name: 'versionRange',
          type: 'custom',
          silent: true,
          tooltip: { show: false },
          z: 1,


          data: groups.map((g, gi) => [g.from, g.to, `v${groups[gi].version}`]),
          renderItem: (params, api) => {
            const from = api.value(0);
            const to = api.value(1);
            const label = api.value(2);
            const a = api.coord([from, 0]);
            const b = api.coord([to, 0]);
            const single = from === to;
            const color = COLORS.versionDivider;
            // 轴线的 y 位置（类目轴的 0 值坐标就是轴本身）
            const axisY = a[1];

            const textY = axisY + 11;
            // 横线在版本号下方 11px：两端竖虚线长 20px，能画出 3 段 dash
            const lineY = axisY + 22;
            const children = [];

            if (single) {

              children.push({
                type: 'text',
                x: a[0],
                y: textY,
                style: {
                  text: label,
                  fill: '#8b8b96',
                  fontSize: 10.5,
                  align: 'center',
                  verticalAlign: 'middle',
                },
              });
            } else {
              // 多柱版本：横线 + 两端竖虚线 + 居中版本号
              children.push({
                type: 'line',
                shape: { x1: a[0], y1: lineY, x2: b[0], y2: lineY },
                style: { stroke: color, lineWidth: 2, lineCap: 'round' },
              });

              children.push({
                type: 'line',
                shape: { x1: a[0], y1: axisY + 2, x2: a[0], y2: lineY },
                style: { stroke: color, lineWidth: 1.4, lineDash: [3, 3] },
              });
              children.push({
                type: 'line',
                shape: { x1: b[0], y1: axisY + 2, x2: b[0], y2: lineY },
                style: { stroke: color, lineWidth: 1.4, lineDash: [3, 3] },
              });

              children.push({
                type: 'text',
                x: (a[0] + b[0]) / 2,
                y: textY,
                style: {
                  text: label,
                  fill: '#8b8b96',
                  fontSize: 10.5,
                  align: 'center',
                  verticalAlign: 'middle',
                },
              });
            }
            return { type: 'group', children };
          },
        },
        {

          name: 'tagHighlight',
          type: 'custom',
          silent: true,
          tooltip: { show: false },

          z: 2.8,
          data: [],
          renderItem: (params, api) => {
            const from = api.value(0);
            const to = api.value(1);
            const a = api.coord([from, 0]);
            const b = api.coord([to, 0]);

            const n = api.value(2); // 类目总数，由 data 第三位带进来
            const catW = params.coordSys.width / n;
            const half = catW / 2;
            const x1 = Math.min(a[0], b[0]) - half;
            const x2 = Math.max(a[0], b[0]) + half;

            const top = params.coordSys.y;
            const h = params.coordSys.height;
            return {
              type: 'rect',
              shape: { x: x1, y: top, width: x2 - x1, height: h },

              style: { fill: DIM_FILL },
            };
          },
        },
        {

          name: 'tagHighlightLift',
          type: 'custom',
          silent: true,
          tooltip: { show: false },
          z: 1,
          data: [],
          renderItem: (params, api) => {
            const from = api.value(0);
            const to = api.value(1);
            const a = api.coord([from, 0]);
            const b = api.coord([to, 0]);
            // 与压暗层同一套半格算法，两层边界才严丝合缝（不要各写一份）
            const n = api.value(2);
            const catW = params.coordSys.width / n;
            const half = catW / 2;
            const x1 = Math.min(a[0], b[0]) - half;
            const x2 = Math.max(a[0], b[0]) + half;
            const top = params.coordSys.y;
            const h = params.coordSys.height;
            return {
              type: 'rect',
              shape: { x: x1, y: top, width: x2 - x1, height: h },
              style: { fill: LIFT_FILL },
            };
          },
        },
      ],
    };
    return applyHover(option, hoverTag, c, idxs);
  }

function applyHover(option, tag, chart, idxs) {
 if (!tag || !idxs.length) return option;
 const line = tag.highlight === 'line';
 const hits = new Set(line ? [] : barsOfTag(tag, chart, idxs));
 if (!line && !hits.size) return option;
 const sorted = [...hits].sort((a,b)=>a-b);
 const dim = []; let cursor = 0;
 for (const h of sorted) { if (h > cursor) dim.push([cursor,h-1]); cursor=h+1; }
 if (cursor < idxs.length) dim.push([cursor,idxs.length-1]);
 for (const s of option.series) {
  if (s.name === 'tagHighlight') { s.data=dim.map(([a,b])=>[a,b,idxs.length]); if(line) s.z=40; }
  if (s.name === 'tagHighlightLift') s.data=line ? [] : runsOfHits(sorted).map(([a,b])=>[a,b,idxs.length]);
  if (s.name === 'total') s.data=s.data.map(item=>({...item,label:{color:hits.has(item.value[0]) ? '#e8e8ee' : '#5a5a62'}}));
  if (s.name === 'avatar') s.data=s.data.map(item=>({...item,itemStyle:{opacity:hits.has(item.value[0]) ? 1 : 0.3}}));
 }
 if (line) { const i=option.series.findIndex(s=>s.name==='winRate'); const [s]=option.series.splice(i,1); s.z=50; option.series.push(s); }
 return option;
}

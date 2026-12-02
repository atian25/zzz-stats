/** Presentation helpers only: computed report metrics, order and costs stay authoritative. */
export const fill = (tpl, vars) => String(tpl ?? '').replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
const pad2 = n => String(n).padStart(2, '0');
/** Preserve all/subset selection intent when the authoritative version list changes. */
export function reconcileMajors(selected, previous, next) {
 const wasAll = !selected.size || previous.every(major => selected.has(major));
 return new Set(wasAll ? next : next.filter(major => selected.has(major)));
}
export function versionVisible(row, selected, all = []) {
 return !selected.size || (all.length && selected.size >= all.length) || selected.has(String(row.version ?? '').split('.')[0]);
}
export function visibleIndices(chart, majors, all = []) { return chart.rounds.map((_,i)=>i).filter(i=>versionVisible(chart.rounds[i],majors,all)); }
export function tierOf(round, perUp, cfg) { return round.total <= cfg.numbers.extremePulls ? 'extreme' : round.total > perUp ? 'bad' : 'good'; }
export function barsOfTag(tag, chart, idxs) {
 const posOf = new Map(idxs.map((orig,pos)=>[orig,pos]));
 if (tag.multiGoldSorts?.length) return [...new Set(tag.multiGoldSorts.filter(s=>s!=null).map(sort=>posOf.get(chart.rounds.findIndex(r=>r.sort===Number(sort) || r.side.some(x=>x.sort===Number(sort))))).filter(p=>p!=null))];
 // Index-based tags refer to the character pool, never reuse those indexes for a different channel.
 if (chart.key !== 'character_up') return [];
 const out=[]; for(const range of tag.bars ?? []) { const [a,b]=range.split('-').map(Number); for(let i=a;i<=b;i++) if(posOf.has(i)) out.push(posOf.get(i)); }
 return [...new Set(out)];
}
export function runsOfHits(hits) { const out=[]; for(const h of hits) { const last=out.at(-1); if(last && h===last[1]+1) last[1]=h; else out.push([h,h]); } return out; }
export function maskName(name, cfg) { if(!name) return ''; const c=cfg.privacy.maskName; return c.keepFirst ? name.slice(0,1)+c.mask : c.mask.repeat(name.length); }
export function maskUid(uid, cfg) { const c=cfg.privacy.maskUid; if(!uid || uid.length<=c.keepHead+c.keepTail) return uid || ''; return uid.slice(0,c.keepHead)+c.mask.repeat(uid.length-c.keepHead-c.keepTail)+(c.keepTail ? uid.slice(-c.keepTail) : ''); }
export function barWidth(pct, cfg) { return `max(${cfg.numbers.detailBarMinPx}px, calc((100% - 34px) * ${Math.max(0, Math.min(1,pct)).toFixed(4)}))`; }
export function pityTip(pity) { const last=pity.last ? `\n上一个 S：${pity.last.name}${pity.last.version ? `（v${pity.last.version}）` : ''}` : ''; return `已垫 ${pity.cur} 抽，还差 ${pity.remain ?? '—'} 抽到保底（${pity.cap} 抽保底）${last}`; }

export function quoteName(name) {
    const s = String(name ?? '');
    return /[「『]/.test(s) ? s : `「${s}」`;
  }

export function fmtTime(sec) {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

export function buildRowTip(row, ch, merged) {

    const head = row.portrait ? `${row.name} · ${row.portrait}` : row.name;
    const lines = [head, `v${row.version} · ${fmtTime(row.recordTime)}`];

    const pullsLine = row.firstGold
      ? `本频道首个金，${row.pulls} 抽`
      : `距上一个金 ${row.pulls} 抽`;
    if (!ch.has5050) {
      lines.push(pullsLine);
    } else if (!merged) {
      lines.push(`${pullsLine} · ${row.isUp ? 'UP' : '歪'}`);
    } else if (row.off > 0) {

      const lost = (row.losts || []).map((x) => `${x.name} ${x.count} 抽`).join('、');
      const extra = (row.side || []).map((x) => `十连副金 ${x.name} ${x.count} 抽`).join('、');
      lines.push(`本轮 ${row.pulls} 抽 ＝ UP ${row.up} + 歪 ${row.off}`);
      lines.push(`歪出：${[lost, extra].filter(Boolean).join('、') || '—'}`);
    } else if ((row.side || []).length) {
      lines.push(`本轮 ${row.pulls} 抽 · 无歪 · 十连副金 ${(row.side || []).map((x) => x.name).join('、')}`);
    } else {
      lines.push(`本轮 ${row.pulls} 抽 · 无歪`);
    }
    return lines.join('\n');
  }

export function dupTerm(c) {
    return c.itemType === 'ItemType_Weapon' ? '精炼' : '影画';
  }

export function buildCharTip(c) {

    if (!c.isUp) {
      const head = `${c.name} · ${c.portraits} ${dupTerm(c)}`;
      const srcs = c.sources ?? [];
      if (!srcs.length || srcs.length !== c.appearances) return head;
      const detail = srcs.map((s, i) => {
        const label = i === 0 ? '本体' : `${dupTerm(c)}${i}`;
        const ver = s.version ? ` · v${s.version}` : '';
        let where;
        if (s.kind === 'perm') {
          where = `常驻 ${s.count} 抽`;
        } else if (s.kind === 'side') {
          where = `抽${quoteName(s.upName)}时十连副金`;
        } else {
          where = `抽${quoteName(s.upName)}时 ${s.count} 抽歪出`;
        }
        return `${label}：${where}${ver}`;
      });
      return [head, ...detail].join('\n');
    }
    const lines = (c.gains ?? []).map((g, i) => {

      const losses = (g.losses ?? [])
        .map((x) => `${x.count} 抽歪${quoteName(x.name)}`)
        .join('、');
      const label = i === 0 ? '本体' : `${dupTerm(c)}${i}`;

      const cost = losses ? `${g.total} 抽（${losses}）` : `${g.total} 抽`;
      return `${label}：${cost} · v${g.version} · ${fmtDate(g.recordTime)}`;
    });


    const per = c.upRounds > 0 ? (c.pulls / c.upRounds) : null;
    const avgLine = per == null
      ? null
      : `均抽：${per.toFixed(1)} 抽（${c.upRounds} 只 / ${c.pulls} 抽）`
        + (c.lostRounds > 0 ? ` · 歪 ${c.lostRounds} 次` : '');
    if (!lines.length) {
      return avgLine
        ? `${c.name} · ${c.portraits} ${dupTerm(c)} · ${c.pulls} 抽\n${avgLine}`
        : `${c.name} · ${c.portraits} ${dupTerm(c)} · ${c.pulls} 抽`;
    }
    return avgLine ? lines.join('\n') + '\n' + avgLine : lines.join('\n');
  }

export function fmtDate(sec) {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

export function tipLines(round, perUp, cumRate, CFG) {
    const T = CFG.copy.tip;
    const lines = [];
    const lead = round.side.length ? `${round.side.map((s) => s.name).join('、')} → ` : '';
    const losses = round.off > 0 ? '' : '';
    lines.push(`${lead}${round.name}`);
    lines.push(`卡池 v${round.version} · ${fmtTime(round.recordTime)}`);
    if (round.direct) {
      lines.push(fill(T.direct, { total: round.total }));
      if (round.side.length) lines.push(T.multiGoldRound);
      if (round.total < perUp) lines.push(T.nearMiss);
    } else if (round.guar) {
      lines.push(fill(T.guaranteed, { total: round.total, from: round.guarFrom }));
    } else {
      // 名字本身已带「」的（如「11号」）不再套一层，否则会出现「「11号」」
      lines.push(fill(T.lost, { total: round.total, off: round.off, names: quoteName(round.lossNames || '') }));
    }
    lines.push(fill(T.winRate, { rate: cumRate }));
    return lines.filter(Boolean).join('\n');
  }

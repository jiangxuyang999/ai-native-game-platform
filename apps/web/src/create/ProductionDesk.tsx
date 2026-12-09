import { useId, useLayoutEffect, useRef } from 'react';
import type { JobDetail } from './create-api.ts';
import type { FeedPhase } from './job-feed.ts';
import { stageStation, stationCards, stations } from './production.ts';
import type { ProductionRow } from './production.ts';

const linkLabels: Record<FeedPhase, string> = {
  loading: '正在读取任务', connecting: '正在接入直播', live: '实时接收中', recovering: '正在恢复连接',
  paused: '自动恢复已暂停', inaccessible: '记录不可访问', ended: '制作记录已收齐',
};
export function FeedIndicator({ phase = 'loading' }: { phase?: FeedPhase }) {
  return <span className="m2-create__link" data-testid="create-feed" data-phase={phase}>{linkLabels[phase]}</span>;
}

export function StationBoard({ detail, rows, phase }: { detail?: JobDetail; rows: ProductionRow[]; phase?: FeedPhase }) {
  const last = rows.at(-1);
  // A status-only frame may arrive before a node's started event. Do not assign it an actor.
  const station = last && last.event.stage === detail?.stage ? last.station : detail ? stageStation(detail.stage) : undefined;
  const note = detail?.status === 'failed' ? '制作停下来了，原因见上方提示。'
    : detail?.status === 'succeeded' ? '制作已结束，下面保留了本次实际走过的工序。'
    : phase === 'recovering' || phase === 'paused' ? (last ? '以下是上次确认的记录；断线不代表制作失败。' : '还没有可核实的工序，恢复连接后会继续读取。')
    : !last ? '制作组接手后，这里会显示工序和交付的内容。'
    : last.event.stage === detail?.stage ? `${last.role} · ${last.event.summary}` : '任务状态已更新，等候这一道工序的交接记录。';
  return <section aria-label="制作工序" className="m2-create__board" data-testid="create-production">
    <header className="m2-create__board-head">
      <p className="eyebrow">工序看板</p>
      <h3>{detail?.status === 'succeeded' ? '本次制作回顾' : station ? stations[station].title : '从创意到可玩草稿'}</h3>
      <p>{note}</p>
    </header>
    <ol className="m2-create__stations">
      {stationCards(rows, detail?.status).map((card, index) => <li key={card.id} data-testid={`create-station-${card.id}`} data-tone={card.tone}>
        <div className="m2-create__station-head"><span aria-hidden="true">0{index + 1}</span><strong>{card.title}</strong><small>{card.label}</small></div>
        {card.facts.length ? <>
          {card.tone === 'delivered' && <p className="m2-create__order-owner">{card.role} · {card.product}</p>}
          <ul className="m2-create__facts m2-create__order">{card.facts.map(fact => <li key={fact}>{fact}</li>)}</ul>
        </> : <p>{card.summary}</p>}
      </li>)}
    </ol>
  </section>;
}

export function HandoffLog({ rows, selected, phase }: { rows: ProductionRow[]; selected: boolean; phase?: FeedPhase }) {
  const id = useId(), list = useRef<HTMLOListElement>(null), follow = useRef(true), hasLive = useRef(false);
  const latest = rows.at(-1)?.event.seq;
  useLayoutEffect(() => {
    // Follow only inside the scrollable desktop log, and only if the reader was at its end.
    // Do not move the page, an older entry being inspected, or a freshly opened historical log.
    const box = list.current;
    if (phase === 'live') hasLive.current = true;
    if (!box || !follow.current || (phase === 'ended' && !hasLive.current) || box.scrollHeight <= box.clientHeight ||
        box.querySelector('details[open]:focus-within')) return;
    box.scrollTop = box.scrollHeight;
  }, [latest, phase]);
  return <>
    <div className="m2-create__heading"><h2>{selected ? '本次制作事件' : '制作事件记录'}</h2>
      {rows.length > 1 && <a className="m2-create__jump" href={`#${id}-${rows.at(-1)!.event.seq}`}>看最新一条 ↓</a>}
    </div>
    {selected && <p className="m2-create__help">本栏按序记录本次创作的交接与验收。玩家实际操作可在草稿就绪后通过「私有试玩」体验。</p>}
    {!selected ? <div className="m2-create__guide">
      <p><strong>谁在做？</strong> 策划定玩法，美术从已有素材中选用图集，也可以用你上传的角色图。规则制作员接手做成游戏。</p>
      <p><strong>交出了什么？</strong> 看关卡大纲、实际选用的素材和测试结果。只有需要返修时才会留下返修记录。</p>
      <p><strong>制作记录与试玩</strong> 交接和验收会显示在记录栏。草稿存好后，点击「私有试玩」进入玩家视角；发布由你决定。</p>
    </div> : !rows.length ? <p className="m2-create__help">{phase === 'inaccessible' || phase === 'paused' ? '暂时无法读取交接记录。'
      : phase === 'ended' ? '本次任务没有留下工序记录。' : '尚未收到工序记录。收到后会在这里按执行顺序出现。'}</p>
      : <ol className="m2-create__timeline" aria-label="按执行顺序排列的制作事件" tabIndex={0} ref={list}
        onScroll={e => { const box = e.currentTarget; follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}>
        {rows.map(row => <TimelineEvent key={row.event.seq} id={`${id}-${row.event.seq}`} row={row} />)}
      </ol>}
  </>;
}

function TimelineEvent({ row, id }: { row: ProductionRow; id: string }) {
  const { event, station, role, from, label, facts, tone } = row;
  return <li id={id} data-testid="create-event" data-seq={event.seq} data-stage={event.stage} data-outcome={event.outcome}
    data-role={event.role ?? ''} data-elapsed-ms={event.elapsedMs} data-tone={tone}>
    <div className="m2-create__event-title"><strong>{stations[station].title}</strong><span>{label}</span></div>
    <p className="m2-create__handoff">{from && <>{from} <span aria-label="交给">→</span> </>}{role}</p>
    <p>{event.summary}</p>
    {facts.length > 0 && <div className="m2-create__receipt" data-testid="create-event-facts">
      <strong>{tone === 'queued' || tone === 'working' ? '接到的内容' : tone === 'issue' ? '本步反馈' : stations[station].product}</strong>
      <ul className="m2-create__facts">{facts.map(fact => <li key={fact}>{fact}</li>)}</ul>
    </div>}
    <details className="m2-create__diagnostics"><summary>查看执行回执</summary>
      <p className="m2-create__help">记录 {event.seq} · {event.role ?? '未标注角色'} · {event.elapsedMs} ms</p>
      {event.inputSummary && <><span>输入</span><pre data-testid="create-event-input">{event.inputSummary}</pre></>}
      {event.outputSummary && <><span>输出</span><pre data-testid="create-event-output">{event.outputSummary}</pre></>}
    </details>
  </li>;
}

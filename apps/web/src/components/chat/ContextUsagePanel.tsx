import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import * as Atom from "effect/reactivity/Atom";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { environmentThreadDetails } from "../../state/threads";
import { useState } from "react";
import { useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type ProjectUsageRow,
  type ThreadContextUsage,
} from "@t3tools/contracts/orchestrationV2";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type RunId } from "@t3tools/contracts/baseSchemas";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { useQuietThreadProjection, useQuietThreadVisibleTurnItems } from "../../state/entities";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { ThreadDetailsContext } from "./ThreadDetailsUsage";
import { useThreadTokenUsage } from "./useThreadTokenUsage";
import { Button } from "../ui/button";
import { RefreshCw, Download } from "lucide-react";

const details = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "thread:context",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadContextUsage,
  staleTimeMs: 0,
  refreshTrigger: ({ environmentId, input }) =>
    Atom.map(
      environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, input.threadId)),
      (thread) =>
        thread?.projection.providerTurns.at(-1)?.tokenUsage?.updatedAt ??
        thread?.projection.providerTurns.at(-1)?.status,
    ),
});
const project = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "project:usage",
  tag: ORCHESTRATION_V2_WS_METHODS.getProjectTokenUsage,
  staleTimeMs: 0,
});
const colors = ["#7794cf", "#49ac87", "#bc8ab1", "#cd9d52", "#9984cc", "#4da7bc", "#d78373"];
const row = "flex min-w-0 items-center justify-between gap-3 border-b border-border/60 py-2";
const heading = "mt-5 mb-2 font-medium text-foreground";
const tab =
  "rounded-md px-2 py-1 text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground";
function saveSummary(data: ThreadContextUsage) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "context.json";
  a.click();
  URL.revokeObjectURL(url);
}
type PanelProps = { thread: ScopedThreadRef; runId: RunId | undefined };
export default function ContextUsagePanel({ thread, runId }: PanelProps) {
  const gt = useGT();
  const [overview, setOverview] = useState(false);
  const supported = useThreadTokenUsage(thread).data?.contextInspector === true;
  return (
    <section className="h-full min-h-0 overflow-y-auto p-4 text-xs tabular-nums">
      <div className="flex items-center gap-1">
        <button
          className={tab}
          aria-pressed={!overview}
          onClick={() => setOverview(false)}
        >{gt`Context`}</button>
        <button
          className={tab}
          disabled={!supported}
          aria-pressed={overview}
          onClick={() => setOverview(true)}
        >{gt`Project`}</button>
      </div>
      {overview && supported ? (
        <ProjectSummary thread={thread} />
      ) : (
        <ThreadSummary thread={thread} runId={runId} />
      )}
    </section>
  );
}

function ThreadSummary({ thread, runId }: PanelProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const fmt = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 });
  const p = useQuietThreadProjection(thread)?.projection;
  const entries = useQuietThreadVisibleTurnItems(thread);
  const active = p?.providerThreads.find((t) => t.id === p.thread.activeProviderThreadId);
  const live = latestProviderTurnTokenUsage(p?.providerTurns ?? [], p, active);
  const snapshot = deriveLatestContextWindowSnapshot(entries ?? [], live, active);
  const usage = useThreadTokenUsage(thread).data;
  const query = useEnvironmentQuery(
    usage?.contextInspector && active?.driver === "opencode"
      ? details({
          environmentId: thread.environmentId,
          input: { threadId: thread.threadId, providerThreadId: active.id },
        })
      : null,
  );
  const data = query.data;
  const cache = data?.cache.session;
  const denominator = cache ? cache.input + cache.cacheRead + cache.cacheWrite : 0;
  const [selectedMode, setMode] = useState<"delta" | "prompt" | "cacheRead" | "speed">(
    runId ? "speed" : "delta",
  );
  const speeds = (usage?.runs ?? []).flatMap(({ usage, runId: current }, i) =>
    usage.generation?.durationMs
      ? [
          {
            seq: i + 1,
            selected: current === runId,
            value: (usage.generation.outputTokens * 1000) / usage.generation.durationMs,
          },
        ]
      : [],
  );
  const mode = !data?.steps.length
    ? "speed"
    : selectedMode === "speed" && !speeds.length
      ? "delta"
      : selectedMode;
  const points =
    !data || mode === "speed"
      ? speeds
      : (data?.steps ?? []).map((s) => ({ seq: s.seq, value: s[mode], selected: false }));
  const focus = points.findIndex((point) => point.selected);
  const start = Math.max(
    0,
    focus < 0 ? points.length - 100 : Math.min(points.length - 100, focus - 50),
  );
  const visible = points.slice(start, start + 100);
  const max = Math.max(0, ...visible.map((s) => Math.abs(s.value)));
  const labels: Record<string, string> = {
    codemode: "Code Mode",
    files: gt`Files`,
    shell: gt`Terminal`,
    agents: gt`Agents`,
    media: gt`Media`,
    compaction: gt`Compaction`,
    notices: gt`Notices`,
    skills: gt`Skills`,
    agents_global: gt`Global instructions`,
    agents_local: gt`Project instructions`,
    mcp: "MCP",
    cm_catalog: gt`Tool catalog`,
    baseline: gt`System`,
    reasoning: gt`Reasoning`,
    chat: gt`Messages`,
  };
  const label = (id: string) => (Object.hasOwn(labels, id) ? labels[id] : id);
  const buckets = (data?.buckets ?? [])
    .filter((b) => b.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
  const total = buckets.reduce((n, b) => n + b.tokens, 0);
  const percent = (n: number) =>
    n.toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 });
  return (
    <>
      <div className={row}>
        <span className="min-w-0 truncate">
          {active?.driver} ·{" "}
          {data
            ? new Date(query.dataUpdatedAt).toLocaleTimeString(locale)
            : snapshot
              ? new Date(snapshot.updatedAt).toLocaleTimeString(locale)
              : gt`No data`}
        </span>
        <div className="flex">
          {data ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Download summary`}
              onClick={() => saveSummary(data)}
            >
              <Download />
            </Button>
          ) : null}
          {usage?.contextInspector && active?.driver === "opencode" ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh`}
              disabled={query.isPending}
              onClick={query.refresh}
            >
              <RefreshCw />
            </Button>
          ) : null}
        </div>
      </div>
      {snapshot ? <ThreadDetailsContext usage={snapshot} /> : null}
      {data ? (
        <>
          <div className={row}>
            <span>{gt`Measured context`}</span>
            <b>
              {fmt(data.window.measured)}
              {data.window.limit > 0
                ? " / " +
                  fmt(data.window.limit) +
                  " · " +
                  percent(data.window.measured / data.window.limit)
                : null}
            </b>
          </div>
          {data.window.compactionTrigger ? (
            <div className={row}>
              {gt`Until compaction`}
              <span>{fmt(Math.max(0, data.window.compactionTrigger - data.window.measured))}</span>
            </div>
          ) : null}
          <div className={row}>
            {gt`Session cache hits`}
            <b>{cache && denominator ? percent(cache.cacheRead / denominator) : "–"}</b>
          </div>
          <div className={row}>
            {gt`Compactions`}
            <span>{fmt(data.compactionCount)}</span>
          </div>
        </>
      ) : (
        <p className="mt-3 text-muted-foreground">
          {query.isPending
            ? gt`Loading…`
            : query.error
              ? gt`Could not load context details`
              : gt`No category breakdown available for this session.`}
        </p>
      )}
      {total > 0 ? (
        <>
          <h3 className={heading}>
            {gt`Estimated breakdown`} · ≈{fmt(total)}
          </h3>
          <div className="flex h-24 gap-0.5 overflow-hidden rounded-lg">
            {buckets.map((b, i) => (
              <button
                key={b.id}
                type="button"
                className="min-w-0 overflow-hidden rounded-sm text-left"
                style={{ flex: b.tokens, backgroundColor: colors[i % colors.length] + "55" }}
                aria-label={label(b.id) + " · " + fmt(b.tokens)}
                onClick={() => {
                  const target = document.getElementById("context-" + thread.threadId + "-" + b.id);
                  if (target instanceof HTMLDetailsElement) {
                    target.open = true;
                    target.scrollIntoView({ block: "nearest" });
                  }
                }}
              >
                {b.tokens / total > 0.1 ? (
                  <span className="block truncate px-1.5">
                    {label(b.id)}
                    <br />
                    <b>{percent(b.tokens / total)}</b>
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {data?.steps.length || speeds.length ? (
        <>
          <h3 className={heading}>
            {mode === "speed" ? gt`Generation by request` : gt`Context by step`}
          </h3>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ["delta", gt`Added`],
                ["prompt", gt`Total`],
                ["cacheRead", gt`Cache`],
                ["speed", gt`tok/s`],
              ] as const
            ).map(([key, title]) => (
              <button
                key={key}
                className={tab}
                disabled={key === "speed" ? !speeds.length : !data?.steps.length}
                aria-pressed={key === mode}
                onClick={() => setMode(key)}
              >
                {title}
              </button>
            ))}
          </div>
          <div className="mt-2 flex h-24 items-end gap-px rounded-md bg-muted/40 p-2">
            {visible.map(({ seq, value, selected }) => (
              <Tooltip key={seq}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={"#" + seq + " · " + fmt(value)}
                      className="max-w-6 flex-1 rounded-t-sm bg-foreground/60 hover:bg-foreground data-[negative=true]:bg-warning data-[selected=true]:bg-primary"
                      data-selected={selected}
                      data-negative={value < 0}
                      style={{ height: Math.max(2, (Math.abs(value) / (max || 1)) * 100) + "%" }}
                    />
                  }
                />
                <TooltipPopup>
                  #{seq} · {fmt(value)}
                </TooltipPopup>
              </Tooltip>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-muted-foreground">
            <span>#{visible[0]?.seq}</span>
            {focus >= 0 ? (
              <b>
                #{points[focus]?.seq} · ≈{fmt(points[focus]!.value)} {gt`tok/s`}
              </b>
            ) : null}
            <span>
              {gt`Peak`} {fmt(max)}
            </span>
            <span>#{visible.at(-1)?.seq}</span>
          </div>
        </>
      ) : null}
      {([false, true] as const).map((config) => {
        const group = buckets.filter(
          (b) =>
            ["agents_global", "agents_local", "skills", "mcp", "cm_catalog", "baseline"].includes(
              b.id,
            ) === config,
        );
        return group.length ? (
          <div key={String(config)}>
            <h3 className={heading}>{config ? gt`Settings and rules` : gt`Session`}</h3>
            {group.map((b) => (
              <details key={b.id} id={"context-" + thread.threadId + "-" + b.id}>
                <summary className={row + " cursor-pointer"}>
                  <span className="min-w-0 flex-1 truncate">{label(b.id)}</span>
                  <span className="h-1 w-1/4 overflow-hidden rounded bg-muted">
                    <span
                      className="block h-full"
                      style={{
                        width: percentCSS(b.tokens / total),
                        backgroundColor: colors[buckets.indexOf(b) % colors.length],
                      }}
                    />
                  </span>
                  <b>{fmt(b.tokens)}</b>
                  <span className="w-12 text-right text-muted-foreground">
                    {percent(b.tokens / total)}
                  </span>
                </summary>
                <div className="bg-muted/30 px-3 py-1">
                  {gt`Items`}: {fmt(b.count)}
                  {b.items
                    .map((item, index) => ({ ...item, rank: index + 1 }))
                    .map((item) => (
                      <div key={item.rank} className={row}>
                        <span>{item.ref?.toolName ?? "#" + item.rank}</span>
                        <span>≈{fmt(item.tokens)}</span>
                      </div>
                    ))}
                </div>
              </details>
            ))}
          </div>
        ) : null;
      })}
      {snapshot ? (
        <>
          <h3 className={heading}>{gt`Last request`}</h3>
          {(
            [
              [gt`Input`, snapshot.inputTokens],
              [gt`Cached input`, snapshot.cachedInputTokens],
              [gt`Output`, snapshot.outputTokens],
              [gt`Reasoning`, snapshot.reasoningOutputTokens],
            ] as const
          ).map(([name, value]) =>
            value != null ? (
              <div key={name} className={row}>
                {name}
                <b>{fmt(value)}</b>
              </div>
            ) : null,
          )}
        </>
      ) : null}
    </>
  );
}
function percentCSS(n: number) {
  return n * 100 + "%";
}

function ProjectSummary({ thread }: { thread: ScopedThreadRef }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const q = useEnvironmentQuery(
    project({ environmentId: thread.environmentId, input: { threadId: thread.threadId, days } }),
  );
  const rows = q.data?.slice(0, 1000) ?? [];
  const fmt = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 });
  const sum = (list: readonly ProjectUsageRow[]) =>
    list.reduce(
      (a, b) => ({
        input: a.input + b.input,
        output: a.output + b.output,
        cached: a.cached + b.cached,
        timed: a.timed + b.timed,
        turns: a.turns + b.turns,
        partial: a.partial + b.partial,
        generated: a.generated + b.generated,
        durationMs: a.durationMs + b.durationMs,
      }),
      {
        input: 0,
        output: 0,
        cached: 0,
        timed: 0,
        turns: 0,
        partial: 0,
        generated: 0,
        durationMs: 0,
      },
    );
  const totals = sum(rows);
  const groups = (key: "model" | "threadId") => {
    const grouped = new Map<string, ProjectUsageRow[]>();
    for (const entry of rows) {
      const group = grouped.get(entry[key]);
      if (group) group.push(entry);
      else grouped.set(entry[key], [entry]);
    }
    return [...grouped.values()]
      .flatMap((group) => {
        if (!group?.length) return [];
        const s = sum(group);
        return [{ ...s, first: group[0]!, total: s.input + s.output }];
      })
      .sort((a, b) => b.total - a.total);
  };
  const speed = (s: typeof totals) =>
    s.durationMs > 0 ? "≈" + fmt((s.generated * 1000) / s.durationMs) + " " + gt`tok/s` : "–";
  return (
    <>
      <div className={row}>
        <div>
          {([1, 7, 30] as const).map((d) => (
            <button key={d} className={tab} onClick={() => setDays(d)} aria-pressed={days === d}>
              {d === 1 ? gt`24 hours` : d === 7 ? gt`7 days` : gt`30 days`}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Refresh`} onClick={q.refresh}>
          <RefreshCw />
        </Button>
      </div>
      {q.error ? (
        <p>{gt`Could not load project usage`}</p>
      ) : !rows.length ? (
        <p>{q.isPending ? gt`Loading…` : gt`No data`}</p>
      ) : (
        <>
          <h3 className={heading}>{gt`Main agent usage`}</h3>
          {totals.partial > 0 || rows.length !== q.data?.length ? (
            <p className="text-warning">{gt`Partial data`}</p>
          ) : null}
          <div className={row}>
            {gt`Total`}
            <b>{fmt(totals.input + totals.output)}</b>
          </div>
          <div className={row}>
            {gt`Input`}
            <span>{fmt(totals.input)}</span>
          </div>
          <div className={row}>
            {gt`Cached input`}
            <span>
              {fmt(totals.cached)}{" "}
              {totals.input && !totals.partial
                ? " · " + fmt((100 * totals.cached) / totals.input) + "%"
                : null}
            </span>
          </div>
          <div className={row}>
            {gt`Output`}
            <span>{fmt(totals.output)}</span>
          </div>
          <div className={row}>
            {gt`Measured turns`}
            <span>
              {totals.timed} / {totals.turns} · {speed(totals)}
            </span>
          </div>
          {(["model", "threadId"] as const).map((key) => (
            <div key={key}>
              <h3 className={heading}>{key === "model" ? gt`Models` : gt`Chats`}</h3>
              {groups(key).map((s) => (
                <div key={s.first[key]} className={row}>
                  {key === "model" ? (
                    <span className="truncate">{s.first.model || gt`Unknown or mixed`}</span>
                  ) : (
                    <Link
                      className="truncate hover:underline"
                      to="/$environmentId/$threadId"
                      params={{ environmentId: thread.environmentId, threadId: s.first.threadId }}
                    >
                      {s.first.title}
                    </Link>
                  )}
                  <span className="shrink-0 text-muted-foreground">{speed(s)}</span>
                  <b>{fmt(s.total)}</b>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </>
  );
}

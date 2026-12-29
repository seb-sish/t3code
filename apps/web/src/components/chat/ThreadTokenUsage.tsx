/* oxlint-disable t3code/no-untranslated-copy -- Fork UI copy is not translated yet. */
import { useGT } from "gt-react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useRightPanelStore } from "../../rightPanelStore";
import type { OrchestrationV2TokenUsageTotals } from "@t3tools/contracts/orchestrationV2";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useThreadTokenUsage } from "./useThreadTokenUsage";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat("en-US");

export function ThreadTokenUsage({
  thread,
  runId,
}: {
  readonly thread: ScopedThreadRef;
  readonly runId?: RunId;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const query = useThreadTokenUsage(thread);
  const usage =
    runId === undefined
      ? query.data?.total
      : query.data?.runs.find((run) => run.runId === runId)?.usage;
  const label = runId === undefined ? "Chat tokens" : "Request tokens";
  const text = usage?.recordedTurns
    ? compact.format(usage.totalTokens)
    : query.isPending
      ? "…"
      : "no data";
  const generation = usage?.generation;
  const format = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 });
  const metadata =
    runId && usage
      ? [
          usage.models?.map((m) => m.split("/").at(-1)).join(", "),
          usage.elapsedMs !== undefined ? format(usage.elapsedMs / 1000) + " " + gt`s` : null,
          generation && generation.durationMs > 0
            ? (generation.estimated ? "≈" : "") +
              format((generation.outputTokens * 1000) / generation.durationMs) +
              " " +
              gt`tok/s`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
      {metadata ? (
        <button
          type="button"
          className="cursor-pointer text-xs text-muted-foreground tabular-nums hover:text-foreground"
          onClick={() => runId && useRightPanelStore.getState().openContextRun(thread, runId)}
        >
          {metadata}
        </button>
      ) : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              tabIndex={0}
              className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums"
            />
          }
        >
          {label}: {text}
          {usage && usage.unavailableTurns > 0 && usage.recordedTurns > 0 ? "+" : ""}
        </TooltipTrigger>
        <TooltipPopup className="max-w-xs">
          {usage?.recordedTurns ? (
            <TokenBreakdown usage={usage} />
          ) : query.error ? (
            "Token usage is currently unavailable."
          ) : (
            "The provider has not reported token usage for this work."
          )}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

function TokenBreakdown({ usage }: { readonly usage: OrchestrationV2TokenUsageTotals }) {
  const gt = useGT();
  return (
    <div className="space-y-1">
      {usage.generation ? (
        <p>
          {gt`Generated tokens / generation time`}: {usage.generation.outputTokens} /{" "}
          {usage.generation.durationMs} ms · {gt`Includes reasoning, excludes tool waits`}
        </p>
      ) : null}
      <p>
        {usage.unavailableTurns > 0 ? "Known total" : "Total"}: {exact.format(usage.totalTokens)}
      </p>
      <p>
        Input:{" "}
        {usage.inputTokens === undefined ? "not fully reported" : exact.format(usage.inputTokens)} ·
        Output:{" "}
        {usage.outputTokens === undefined ? "not fully reported" : exact.format(usage.outputTokens)}
      </p>
      <p>
        Cached input:{" "}
        {usage.cachedInputTokens === undefined
          ? "not reported"
          : exact.format(usage.cachedInputTokens)}
      </p>
      {usage.reasoningTokens !== undefined ? (
        <p>Reasoning output: {exact.format(usage.reasoningTokens)}</p>
      ) : null}
      <p>Cached input and reasoning are already included in the total.</p>
      {usage.unavailableTurns > 0 ? <p>Partial usage: some turns have missing counters.</p> : null}
      {usage.hasSubagents ? (
        <p>Includes additional usage reported by the provider. Subagent usage may be incomplete.</p>
      ) : null}
    </div>
  );
}

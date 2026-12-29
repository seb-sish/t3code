import * as DateTime from "effect/DateTime";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2RunAttempt,
  OrchestrationV2ThreadTokenUsage,
  OrchestrationV2TokenUsageTotals,
} from "@t3tools/contracts/orchestrationV2";
import type { RunId } from "@t3tools/contracts/baseSchemas";

/** Uses persisted per-turn consumption, never the context window or cumulative provider ledger. */
export function summarizeThreadTokenUsage(records: {
  readonly attempts: ReadonlyArray<Pick<OrchestrationV2RunAttempt, "id" | "runId">>;
  readonly providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>;
}): OrchestrationV2ThreadTokenUsage {
  const runByAttempt = new Map(records.attempts.map((attempt) => [attempt.id, attempt.runId]));
  const byRun = new Map<RunId, Array<OrchestrationV2ProviderTurn>>();
  const turns = records.providerTurns.filter(
    (turn) =>
      turn.runAttemptId !== null &&
      (turn.turnTokenUsage !== undefined ||
        (turn.status !== "pending" && turn.status !== "running")) &&
      turn.turnTokenUsage?.localCommand !== true,
  );
  for (const turn of turns) {
    const runId = turn.runAttemptId === null ? undefined : runByAttempt.get(turn.runAttemptId);
    if (runId === undefined) continue;
    const group = byRun.get(runId) ?? [];
    group.push(turn);
    byRun.set(runId, group);
  }
  return {
    total: sumUsage(turns),
    runs: Array.from(byRun, ([runId, group]) => ({ runId, usage: sumUsage(group) })),
  };
}

function sumUsage(
  turns: ReadonlyArray<OrchestrationV2ProviderTurn>,
): OrchestrationV2TokenUsageTotals {
  const models = new Set<string>();
  let first = Infinity;
  let last = -Infinity;
  let timed = turns.length > 0;
  let generationMs = 0;
  let generated = 0;
  let estimated = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  let reasoningTokens = 0;
  let recordedTurns = 0;
  let unavailableTurns = 0;
  let inputKnown = turns.length > 0;
  let outputKnown = turns.length > 0;
  let cacheKnown = turns.length > 0;
  let reasoningKnown = turns.length > 0;
  let hasSubagents = false;
  for (const turn of turns) {
    const reported = turn.turnTokenUsage;
    for (const model of reported?.models ?? (turn.model ? [turn.model] : [])) models.add(model);
    if (turn.startedAt) first = Math.min(first, DateTime.toEpochMillis(turn.startedAt));
    if (turn.completedAt) last = Math.max(last, DateTime.toEpochMillis(turn.completedAt));
    const g = reported?.generation;
    if (
      turn.status !== "completed" ||
      reported?.usageStatus !== "complete" ||
      !g ||
      g.durationMs <= 0 ||
      g.outputTokens !== reported.outputTokens
    )
      timed = false;
    else {
      generationMs += g.durationMs;
      generated += g.outputTokens;
      estimated ||= g.estimated;
    }
    const usage = reported?.usageStatus === "unavailable" ? undefined : reported;
    if (
      usage?.inputTokens !== undefined ||
      usage?.outputTokens !== undefined ||
      usage?.otherUsage !== undefined
    )
      recordedTurns += 1;
    if (usage?.usageStatus !== "complete") unavailableTurns += 1;
    inputTokens += (usage?.inputTokens ?? 0) + (usage?.otherUsage?.inputTokens ?? 0);
    outputTokens += (usage?.outputTokens ?? 0) + (usage?.otherUsage?.outputTokens ?? 0);
    inputKnown &&= usage?.inputTokens !== undefined;
    outputKnown &&= usage?.outputTokens !== undefined;
    cachedInputTokens += usage?.cachedInputTokens ?? 0;
    reasoningTokens += usage?.reasoningTokens ?? 0;
    const otherTokens =
      (usage?.otherUsage?.inputTokens ?? 0) + (usage?.otherUsage?.outputTokens ?? 0);
    cacheKnown &&= usage?.cachedInputTokens !== undefined && otherTokens === 0;
    reasoningKnown &&= usage?.reasoningTokens !== undefined && otherTokens === 0;
    hasSubagents ||= reported?.hasSubagents === true;
  }
  return {
    ...(models.size ? { models: [...models] } : {}),
    ...(last >= first && turns.every((t) => t.startedAt && t.completedAt)
      ? { elapsedMs: last - first }
      : {}),
    ...(timed && generated > 0
      ? { generation: { durationMs: generationMs, outputTokens: generated, estimated } }
      : {}),
    totalTokens: inputTokens + outputTokens,
    recordedTurns,
    unavailableTurns,
    hasSubagents,
    ...(inputKnown ? { inputTokens } : {}),
    ...(outputKnown ? { outputTokens } : {}),
    ...(cacheKnown ? { cachedInputTokens } : {}),
    ...(reasoningKnown ? { reasoningTokens } : {}),
  };
}

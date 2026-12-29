/**
 * An oh-my-pi (omp) session, read as the payload Claude Code would have sent.
 *
 * omp runs no status line command. Its extension (src/omp/extension.js) reads
 * omp's own session state and hands a snapshot here:
 *
 *   cwd            ctx.cwd
 *   model          ctx.model: id, name, provider, contextWindow
 *   thinking       pi.getThinkingLevel()
 *   usage          ctx.getContextUsage(): tokens, contextWindow, percent
 *   stats          ctx.sessionManager.getUsageStatistics(): cost
 *   sessionId      ctx.sessionManager.getSessionId()
 *   startedAt      when the extension saw the session start
 *   working        true between agent_start and agent_end
 *   version        omp's version, when the runtime names it
 *
 * Every figure is omp's own. omp reports no usage windows, so the payload
 * carries no `rate_limits`. This module has no omp imports, so the suite
 * tests it under Node.
 */

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v) => (typeof v === "string" && v.length > 0 ? v : null);
const count = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Working while omp is on a turn. omp keeps no transcript this plugin reads, so no skills or todos. */
export function ompActivity(snapshot) {
  return {
    skills: [],
    skillsTrueCount: 0,
    todos: null,
    working: snapshot?.working === true,
    background: { shells: 0, agents: 0 },
  };
}

/** The payload Claude Code would have sent, with an `omp` block that marks it as omp's (src/harness.js). */
export function ompPayload(snapshot, { now = Date.now() } = {}) {
  const s = isObject(snapshot) ? snapshot : {};
  const payload = { omp: { version: text(s.version), activity: ompActivity(s) } };
  const cwd = text(s.cwd);
  if (cwd) {
    payload.cwd = cwd;
    payload.workspace = { current_dir: cwd };
  }
  if (text(s.version)) payload.version = s.version;
  if (text(s.sessionId)) payload.session_id = `omp-${s.sessionId}`;

  const model = isObject(s.model) ? s.model : null;
  if (model && text(model.id)) payload.model = { id: model.id, display_name: text(model.name) ?? model.id };
  if (text(s.thinking) && s.thinking !== "off") payload.effort = { level: s.thinking };

  const usage = isObject(s.usage) ? s.usage : null;
  const windowSize = count(usage?.contextWindow) ?? count(model?.contextWindow);
  const cw = {};
  if (windowSize) cw.context_window_size = windowSize;
  if (windowSize && count(usage?.percent) !== null) {
    cw.used_percentage = usage.percent;
    cw.remaining_percentage = 100 - usage.percent;
  }
  if (Object.keys(cw).length) payload.context_window = cw;

  const cost = {};
  if (count(s.stats?.cost) !== null) cost.total_cost_usd = s.stats.cost;
  if (count(s.startedAt) !== null && now >= s.startedAt) cost.total_duration_ms = now - s.startedAt;
  if (Object.keys(cost).length) payload.cost = cost;
  return payload;
}

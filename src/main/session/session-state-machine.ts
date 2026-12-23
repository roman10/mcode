import type { AgentSessionType } from '../../shared/session-agents';
import type { SessionStatus, SessionAttentionLevel, ToolActivityState } from '../../shared/types';
import { USER_CHOICE_MENU_REASON, type KnownHookEvent } from '../../shared/constants';

// --- Types ---

export type HookEventName = KnownHookEvent;

export type AttentionRule =
  | { type: 'clear' }
  | { type: 'clear-if-action' }
  | { type: 'set-action'; reason: string }
  | { type: 'set-action-if-no-pending'; reason: string }
  | { type: 'replace-action-if-no-pending'; reason: string }
  | { type: 'set-info-if-not-action'; reason: string }
  | { type: 'preserve' };

export type LastToolAction =
  | { type: 'set'; toolName: string }
  | { type: 'clear' }
  | { type: 'preserve' };

/**
 * What to do with the session's activity line. `set` summarises the event's
 * tool call in the given state; `settle` turns a still-running activity into
 * done (the turn ended).
 */
export type ActivityAction =
  | { type: 'set'; state: ToolActivityState }
  | { type: 'settle' }
  | { type: 'clear' }
  | { type: 'preserve' };

export interface TransitionResult {
  status: SessionStatus;
  attention: AttentionRule;
  lastTool: LastToolAction;
  activity: ActivityAction;
  selfHealed: boolean;
}

export interface TransitionContext {
  currentStatus: SessionStatus;
  attentionReason: string | null;
  lastTool: string | null;
  toolName: string | null;
  isClaudeSubagent: boolean;
  sessionType?: AgentSessionType;
}

export interface AttentionResolution {
  level: SessionAttentionLevel;
  reason: string | null;
}

// --- Constants ---

/** Tools whose Stop event should transition to 'waiting' instead of 'idle'. */
export const USER_CHOICE_TOOLS = new Set(['ExitPlanMode', 'AskUserQuestion']);

// --- Pure functions ---

/**
 * Compute the state transition for a hook event.
 * Returns null if no transition should occur (e.g., session is ended).
 */
export function computeTransition(
  event: HookEventName,
  ctx: TransitionContext,
): TransitionResult | null {
  if (ctx.currentStatus === 'ended') return null;

  let effectiveStatus = ctx.currentStatus;
  let selfHealed = false;
  if (ctx.currentStatus === 'starting' && event !== 'SessionStart') {
    effectiveStatus = 'active';
    selfHealed = true;
  }

  const waiting = effectiveStatus === 'waiting';
  const choiceTool = ctx.lastTool !== null && USER_CHOICE_TOOLS.has(ctx.lastTool);
  const choiceMenu = ctx.attentionReason === USER_CHOICE_MENU_REASON;
  const codexQuestion = ctx.sessionType === 'codex' && ctx.toolName === 'request_user_input';
  const waitingForCodexAnswer = ctx.sessionType === 'codex' && waiting && ctx.lastTool === 'request_user_input';
  const waitingForChoice = waiting && (choiceTool || choiceMenu);

  switch (event) {
    case 'SessionStart':
      return {
        status: effectiveStatus === 'starting' ? 'active' : effectiveStatus,
        attention: { type: 'clear-if-action' },
        lastTool: { type: 'preserve' },
        activity: { type: 'preserve' },
        selfHealed,
      };

    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      if (event === 'PreToolUse' && codexQuestion) {
        return {
          status: 'waiting',
          attention: { type: 'set-action', reason: 'Codex is waiting for your answer' },
          lastTool: { type: 'set', toolName: 'request_user_input' },
          activity: { type: 'set', state: 'running' },
          selfHealed,
        };
      }
      // Background tool activity shares the parent's session ID. Preserve the
      // parent's question even between its PreToolUse and the menu appearing.
      if ((ctx.isClaudeSubagent && (waitingForChoice || (choiceTool && effectiveStatus === 'active')))
          || (waitingForCodexAnswer && !codexQuestion)) {
        return {
          status: effectiveStatus,
          attention: { type: 'preserve' },
          lastTool: { type: 'preserve' },
          activity: { type: 'preserve' },
          selfHealed,
        };
      }

      const failed = event === 'PostToolUseFailure';
      const finishedChoiceTool = event !== 'PreToolUse' && ctx.toolName !== null
        && (USER_CHOICE_TOOLS.has(ctx.toolName) || codexQuestion);
      const choiceResolved = finishedChoiceTool && (choiceMenu || ((waiting || failed) && ctx.toolName === ctx.lastTool));
      const resumes = (waiting && choiceResolved) || (!failed && (waiting || effectiveStatus === 'idle'));
      const clearsChoiceReason = choiceMenu && (resumes || choiceResolved);
      const toolUpdate: LastToolAction = !failed && ctx.toolName
        ? { type: 'set', toolName: ctx.toolName }
        : { type: 'preserve' };
      const activityState = failed ? 'failed' : event === 'PreToolUse' ? 'running' : 'done';
      return {
        status: resumes ? 'active' : effectiveStatus,
        attention: clearsChoiceReason ? { type: 'clear' }
          : resumes ? { type: 'clear-if-action' } : { type: 'preserve' },
        // A following Stop must not treat the resolved choice as a new menu.
        lastTool: choiceResolved ? { type: 'clear' } : toolUpdate,
        activity: ctx.toolName
          ? { type: 'set', state: activityState }
          : { type: 'preserve' },
        selfHealed,
      };
    }

    case 'Interrupt':
      if (ctx.sessionType !== 'codex') return null;
      return {
        status: 'idle',
        attention: { type: 'clear' },
        lastTool: { type: 'clear' },
        activity: { type: 'settle' },
        selfHealed,
      };

    case 'Stop':
      return computeStopTransition(effectiveStatus, ctx, selfHealed);

    case 'PermissionRequest':
      return {
        status: 'waiting',
        // The permission registry can surface the new request independently.
        attention: ctx.isClaudeSubagent && waitingForChoice ? { type: 'preserve' } : {
          type: 'set-action',
          reason: ctx.toolName ? `Permission needed: ${ctx.toolName}` : 'Permission needed',
        },
        lastTool: { type: 'preserve' },
        activity: { type: 'preserve' },
        selfHealed,
      };

    case 'Notification':
      return {
        status: effectiveStatus,
        attention: waitingForChoice ? { type: 'preserve' } : { type: 'set-info-if-not-action', reason: 'Notification' },
        lastTool: { type: 'preserve' },
        activity: { type: 'preserve' },
        selfHealed,
      };

    case 'UserPromptSubmit': {
      const resumes = effectiveStatus === 'idle' || waiting;
      return {
        status: resumes ? 'active' : effectiveStatus,
        attention: choiceMenu ? { type: 'clear' } : resumes ? { type: 'clear-if-action' } : { type: 'preserve' },
        lastTool: { type: 'clear' },
        activity: { type: 'clear' },
        selfHealed,
      };
    }

    case 'SessionEnd':
      return {
        status: 'ended',
        attention: { type: 'clear' },
        lastTool: { type: 'preserve' },
        activity: { type: 'preserve' },
        selfHealed,
      };
  }
}

function computeStopTransition(
  effectiveStatus: SessionStatus,
  ctx: TransitionContext,
  selfHealed: boolean,
): TransitionResult {
  if (ctx.lastTool && USER_CHOICE_TOOLS.has(ctx.lastTool)) {
    return {
      status: 'waiting',
      attention: { type: 'set-action', reason: USER_CHOICE_MENU_REASON },
      lastTool: { type: 'clear' },
      activity: { type: 'clear' },
      selfHealed,
    };
  }
  const finished = 'Finished — awaiting input';
  let attention: AttentionRule = { type: 'preserve' };
  // Codex Stop is a turn-completion event even when its start hook was missed.
  if (effectiveStatus === 'active' || (ctx.sessionType === 'codex' && effectiveStatus === 'idle')) {
    attention = { type: 'set-action-if-no-pending', reason: finished };
  } else if (effectiveStatus === 'waiting') {
    // The turn ended while a prompt was thought to be up (a permission
    // request denied from mcode or the terminal): the prompt is gone, so
    // replace its reason instead of leaving "Permission needed: …" behind.
    attention = { type: 'replace-action-if-no-pending', reason: finished };
  }
  return {
    status: 'idle',
    attention,
    lastTool: { type: 'preserve' },
    activity: { type: 'settle' },
    selfHealed,
  };
}

/**
 * Resolve an attention rule into a concrete (level, reason) pair.
 *
 * The returned `reason` follows the session-manager's DB update semantics:
 * - If `level !== currentLevel`: both level and reason are written (reason may be null to clear it)
 * - If `level === currentLevel` and `reason !== null`: only reason is written
 * - If `level === currentLevel` and `reason === null`: no DB update for attention
 */
export function resolveAttention(
  rule: AttentionRule,
  currentAttention: SessionAttentionLevel,
  ctx: { hasPendingFollowUp: boolean },
): AttentionResolution {
  switch (rule.type) {
    case 'clear-if-action':
      return currentAttention === 'action'
        ? { level: 'none', reason: null }
        : { level: currentAttention, reason: null };

    case 'set-action':
      return { level: 'action', reason: rule.reason };

    case 'set-action-if-no-pending':
      // Guard: don't re-set action if already action (preserves existing reason)
      if (currentAttention === 'action' || ctx.hasPendingFollowUp) {
        return { level: currentAttention, reason: null };
      }
      return { level: 'action', reason: rule.reason };

    case 'replace-action-if-no-pending':
      return ctx.hasPendingFollowUp
        ? { level: 'none', reason: null }
        : { level: 'action', reason: rule.reason };

    case 'set-info-if-not-action':
      return currentAttention === 'action'
        ? { level: currentAttention, reason: null }
        : { level: 'info', reason: rule.reason };

    case 'clear':
      return { level: 'none', reason: null };

    case 'preserve':
      return { level: currentAttention, reason: null };
  }
}

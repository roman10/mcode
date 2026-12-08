import { create } from 'zustand';

/**
 * Half-typed Kanban quick replies, keyed by session. Kept outside the card so
 * a draft survives the card remounting (column change, project filter) as
 * well as ordinary re-renders. Memory only.
 */
interface ReplyDraftState {
  drafts: Record<string, string>;
  setDraft(sessionId: string, text: string): void;
}

export const useReplyDraftStore = create<ReplyDraftState>((set) => ({
  drafts: {},
  setDraft: (sessionId, text) =>
    set((state) => {
      if (text === '') {
        if (!(sessionId in state.drafts)) return state;
        const { [sessionId]: _removed, ...rest } = state.drafts;
        return { drafts: rest };
      }
      return { drafts: { ...state.drafts, [sessionId]: text } };
    }),
}));

import type { PendingPermission, PermissionDecision, PermissionRespondResult } from './types';

// ---------------------------------------------------------------------------
// Permission prompts answered from mcode (Allow / Deny)
// ---------------------------------------------------------------------------

export interface PermissionsInvokeContract {
  'permission:list':                    { params: []; result: PendingPermission[] };
  'permission:respond':                 { params: [sessionId: string, requestId: string, decision: PermissionDecision]; result: PermissionRespondResult };
}

export interface PermissionsPushContract {
  /** The full pending list, after every change. */
  'permission:changed':                 { params: [requests: PendingPermission[]] };
}

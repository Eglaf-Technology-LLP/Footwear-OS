import { theEngine } from '../account';

/* The owner gives a manager a login of their own, and can take it away. */

export interface Invite {
  /** Shown once: the server keeps only a hash of it. */
  code: string;
  expiresAt: string;
}

/** A new code takes the place of an older one. */
export async function inviteStaff(staffId: string): Promise<Invite> {
  const { answer } = await theEngine().post<{ code: string; expires_at: string }>('invite', { staffId }, (api) => api.call('invite_staff', { p_staff: staffId }));
  return { code: answer.code, expiresAt: answer.expires_at };
}

/** Person → until when the code works. */
export async function openInvites(): Promise<Map<string, string>> {
  const rows = await theEngine().query<{ staff_id: string; expires_at: string }[]>('open_invites');
  return new Map(rows.map((r) => [r.staff_id, r.expires_at]));
}

export const cancelInvite = async (staffId: string): Promise<void> => void (await theEngine().post('cancel invite', { staffId }, (api) => api.call('cancel_invite', { p_staff: staffId })));
export const removeLogin = async (staffId: string): Promise<void> => void (await theEngine().post('remove login', { staffId }, (api) => api.call('remove_staff_login', { p_staff: staffId })));

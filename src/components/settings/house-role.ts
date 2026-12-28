export type HouseRoleName = 'owner' | 'admin' | 'member';

/** Same words as the activity log (`src/lib/audit/labels.ts`). */
export const HOUSE_ROLE_LABEL: Record<HouseRoleName, string> = {
  owner: 'Dueño',
  admin: 'Administrador',
  member: 'Miembro',
};

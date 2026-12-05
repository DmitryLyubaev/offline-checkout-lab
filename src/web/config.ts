/** The till this browser acts as. Fixed by build config; there is no sign-in. */
export const TILL_ID: string = (import.meta.env?.VITE_TILL_ID as string | undefined) ?? 'TILL-01';

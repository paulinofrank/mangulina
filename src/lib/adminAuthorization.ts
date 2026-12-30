import type { User } from "@supabase/supabase-js";

export type AdminRole = "owner" | "admin" | "editor";

export function isConfiguredAdminOwner(
  userId: string | null | undefined,
  role: AdminRole | null | undefined,
  configuredOwnerId: string | undefined,
) {
  return Boolean(configuredOwnerId && userId === configuredOwnerId && role === "owner");
}

export type AdminAccessProfile = {
  email: string;
  role: AdminRole;
  source: "bootstrap" | "member";
};

export function isMuseReviewOwner(
  user: Pick<User, "id" | "email"> | null,
  profile: AdminAccessProfile | null,
  configuredOwnerId: string | undefined,
  bootstrapEmails: string[],
) {
  if (!user?.id || profile?.role !== "owner") return false;
  if (configuredOwnerId) return isConfiguredAdminOwner(user.id, profile.role, configuredOwnerId);
  const configuredEmails = [...new Set(bootstrapEmails.map(email => email.trim().toLowerCase()).filter(Boolean))];
  // Reuse the existing single-account bootstrap configuration. Membership
  // owners are not implicitly selected, and multiple bootstrap owners require
  // an explicit Muse owner UUID to avoid granting approval to all of them.
  return profile.source === "bootstrap" && configuredEmails.length === 1
    && user.email?.trim().toLowerCase() === configuredEmails[0];
}

type MemberAuthorizationRecord = {
  user_id: string | null;
  email: string;
  role: AdminRole;
  status: "active" | "disabled";
};

export function resolveAdminAccessProfile(
  user: Pick<User, "id" | "email"> | null,
  member: MemberAuthorizationRecord | null,
  bootstrap: boolean,
): AdminAccessProfile | null {
  if (!user?.email) return null;
  const email = user.email.trim().toLowerCase();

  if (bootstrap) return { email, role: "owner", source: "bootstrap" };
  if (!member || member.user_id !== user.id || member.status !== "active") return null;

  return { email: member.email, role: member.role, source: "member" };
}

export function adminRoleMeetsMinimum(role: AdminRole, minimumRole: AdminRole) {
  const rank: Record<AdminRole, number> = { editor: 1, admin: 2, owner: 3 };
  return rank[role] >= rank[minimumRole];
}

export function getAdminAuthorizationFailureStatus(
  hasAuthenticatedUser: boolean,
  role: AdminRole | null,
  minimumRole: AdminRole,
): 401 | 403 | null {
  if (!hasAuthenticatedUser) return 401;
  if (!role || !adminRoleMeetsMinimum(role, minimumRole)) return 403;
  return null;
}

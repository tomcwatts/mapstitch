/** The maps made in this browser, with the private links that can change them. */
export type RecentManagedPlan = {
  slug: string;
  url: string;
  manageUrl: string;
  title: string | null;
  stops: number;
  createdAt?: string;
  updatedAt?: string;
  expiresAt?: string;
};

const RECENT_MANAGED_PLANS_KEY = "mapstitch.recentManagedPlans";
const MAX_RECENT_MANAGED_PLANS = 20;

export function readRecentManagedPlans(): RecentManagedPlan[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_MANAGED_PLANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is RecentManagedPlan => {
        if (!entry || typeof entry !== "object") return false;
        const value = entry as Partial<RecentManagedPlan>;
        return (
          typeof value.slug === "string" &&
          typeof value.url === "string" &&
          typeof value.manageUrl === "string" &&
          typeof value.stops === "number"
        );
      })
      .slice(0, MAX_RECENT_MANAGED_PLANS);
  } catch {
    return [];
  }
}

function writeRecentManagedPlans(plans: RecentManagedPlan[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    RECENT_MANAGED_PLANS_KEY,
    JSON.stringify(plans.slice(0, MAX_RECENT_MANAGED_PLANS)),
  );
}

export function upsertRecentManagedPlan(
  current: RecentManagedPlan[],
  plan: RecentManagedPlan,
) {
  const next = [
    plan,
    ...current.filter((entry) => entry.slug !== plan.slug),
  ].slice(0, MAX_RECENT_MANAGED_PLANS);
  writeRecentManagedPlans(next);
  return next;
}

export function removeRecentManagedPlan(current: RecentManagedPlan[], slug: string) {
  const next = current.filter((entry) => entry.slug !== slug);
  writeRecentManagedPlans(next);
  return next;
}

/** The page for editing a shared map, if it was made in this browser. */
export function getEditPath(slug: string): string | null {
  const plan = readRecentManagedPlans().find((entry) => entry.slug === slug);
  const token = plan?.manageUrl.split("#")[1];
  return token ? `/m/${slug}#${token}` : null;
}

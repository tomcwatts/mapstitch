/** Says whether `key` may make another request, given a limit per minute. 0 means no limit. */
export type Limiter = (key: string, limitPerMinute: number) => boolean | Promise<boolean>;

const isUnlimited = (limit: number) => !Number.isFinite(limit) || limit <= 0;

/** Sliding one-minute window. Map order tracks last use, so eviction drops the stalest key. */
export function createMemoryLimiter(maxKeys = 2000, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string, limit: number) => {
    if (isUnlimited(limit)) return true;
    const cutoff = now() - 60_000;
    const recent = (hits.get(key) ?? []).filter((time) => time > cutoff);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now());
    hits.delete(key);
    hits.set(key, recent);
    if (hits.size > maxKeys) hits.delete(hits.keys().next().value as string);
    return allowed;
  };
}

export type RateLimitBinding = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
};

/** Cloudflare counts these across requests. The number itself is set in wrangler.jsonc. */
export function createCloudflareLimiter(binding: RateLimitBinding): Limiter {
  return async (key, limit) => isUnlimited(limit) || (await binding.limit({ key })).success;
}

/** One home or phone can use billions of IPv6 addresses, but they all share the first half. */
export function groupIp(ip: string) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  return ip.split("::")[0].split(":").slice(0, 4).join(":");
}

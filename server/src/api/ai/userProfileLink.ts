import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "../../db/postgres/postgres.js";
import { userProfiles } from "../../db/postgres/schema.js";

export interface LinkedRybbitUser {
  rybbit_user_id: string;
  user_display_name: string;
}

export interface UserProfileRecord {
  userId: string;
  traits: Record<string, unknown> | null;
}

const MATCH_TRAIT_KEYS = ["login", "email", "username"] as const;

function asTrimmedString(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function normalizeTraits(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

export function extractProfileDisplayName(userId: string, traits: Record<string, unknown>): string {
  const name = asTrimmedString(traits.name);
  if (name) return name;
  const fullName = [asTrimmedString(traits.first_name), asTrimmedString(traits.last_name)].filter(Boolean).join(" ");
  if (fullName) return fullName;
  const email = asTrimmedString(traits.email);
  if (email) return email;
  const login = asTrimmedString(traits.login);
  if (login) return login;
  return userId;
}

/**
 * Pure matcher that maps AI `user_id` identifiers (UUID, login, or email) to
 * Rybbit `user_profiles` rows. Prefers exact `user_id` match, then case-insensitive
 * `traits.login`, `traits.email`, `traits.username`.
 */
export function matchAiUsersToProfiles(
  aiUserIds: string[],
  profiles: UserProfileRecord[]
): Map<string, LinkedRybbitUser> {
  const byExactId = new Map<string, LinkedRybbitUser>();
  const byLowerTrait = new Map<string, LinkedRybbitUser>();

  for (const profile of profiles) {
    const traits = normalizeTraits(profile.traits);
    const linked: LinkedRybbitUser = {
      rybbit_user_id: profile.userId,
      user_display_name: extractProfileDisplayName(profile.userId, traits),
    };
    byExactId.set(profile.userId, linked);
    for (const key of MATCH_TRAIT_KEYS) {
      const val = asTrimmedString(traits[key]).toLowerCase();
      if (val && !byLowerTrait.has(val)) {
        byLowerTrait.set(val, linked);
      }
    }
  }

  const resolved = new Map<string, LinkedRybbitUser>();
  for (const raw of aiUserIds) {
    const id = raw.trim();
    if (!id) continue;
    const match = byExactId.get(id) ?? byLowerTrait.get(id.toLowerCase());
    if (match) {
      resolved.set(id, match);
    }
  }
  return resolved;
}

/**
 * Collects all distinct identifier strings (UUID, login, email, username) for a
 * matched user profile so ClickHouse `ai_observations.user_id` can be filtered
 * regardless of whether the AI emitter sent UUID or email/login.
 */
export function collectProfileAliases(requestedUserId: string, profiles: UserProfileRecord[]): string[] {
  const trimmed = requestedUserId.trim();
  if (!trimmed) return [];

  const lowerTarget = trimmed.toLowerCase();
  const aliases = new Set<string>([trimmed]);

  for (const profile of profiles) {
    const traits = normalizeTraits(profile.traits);
    const traitVals = MATCH_TRAIT_KEYS.map(k => asTrimmedString(traits[k])).filter(Boolean);
    const matches =
      profile.userId === trimmed ||
      profile.userId.toLowerCase() === lowerTarget ||
      traitVals.some(v => v.toLowerCase() === lowerTarget);

    if (matches) {
      aliases.add(profile.userId);
      for (const v of traitVals) aliases.add(v);
    }
  }

  return [...aliases];
}

function lowerInSql(expr: ReturnType<typeof sql>, values: string[]) {
  return sql`lower(${expr}) IN (${sql.join(
    values.map(v => sql`${v}`),
    sql`, `
  )})`;
}

/**
 * Resolves a batch of AI `user_id` values against Postgres `user_profiles` for a site.
 * Fails gracefully to an empty map if Postgres is unavailable.
 */
export async function resolveAiUsersToProfiles(
  siteId: number,
  rawUserIds: string[]
): Promise<Map<string, LinkedRybbitUser>> {
  const uniqueIds = [...new Set(rawUserIds.map(id => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const lowerIds = [...new Set(uniqueIds.map(id => id.toLowerCase()))];

  try {
    const rows = await db
      .select({
        userId: userProfiles.userId,
        traits: userProfiles.traits,
      })
      .from(userProfiles)
      .where(
        and(
          eq(userProfiles.siteId, siteId),
          or(
            inArray(userProfiles.userId, uniqueIds),
            lowerInSql(sql`${userProfiles.traits}->>'login'`, lowerIds),
            lowerInSql(sql`${userProfiles.traits}->>'email'`, lowerIds),
            lowerInSql(sql`${userProfiles.traits}->>'username'`, lowerIds)
          )
        )
      );

    return matchAiUsersToProfiles(
      uniqueIds,
      rows.map(r => ({ userId: r.userId, traits: normalizeTraits(r.traits) }))
    );
  } catch {
    return new Map();
  }
}

/**
 * Expands a single `user_id` query filter (Rybbit UUID, login, or email) into all
 * known identifiers from `user_profiles` for this site.
 */
export async function resolveUserFilterAliases(siteId: number, userId: string | undefined): Promise<string[]> {
  const trimmed = userId?.trim();
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  try {
    const rows = await db
      .select({
        userId: userProfiles.userId,
        traits: userProfiles.traits,
      })
      .from(userProfiles)
      .where(
        and(
          eq(userProfiles.siteId, siteId),
          or(
            eq(userProfiles.userId, trimmed),
            sql`lower(${userProfiles.traits}->>'login') = ${lower}`,
            sql`lower(${userProfiles.traits}->>'email') = ${lower}`,
            sql`lower(${userProfiles.traits}->>'username') = ${lower}`
          )
        )
      )
      .limit(10);

    return collectProfileAliases(
      trimmed,
      rows.map(r => ({ userId: r.userId, traits: normalizeTraits(r.traits) }))
    );
  } catch {
    return [trimmed];
  }
}

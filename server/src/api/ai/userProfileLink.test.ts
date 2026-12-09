import { describe, expect, it } from "vitest";
import { buildAiOverviewQuery, buildAiTimeSeriesQuery, buildAiTracesQueries } from "./queries.js";
import {
  collectProfileAliases,
  extractProfileDisplayName,
  matchAiUsersToProfiles,
  type UserProfileRecord,
} from "./userProfileLink.js";

const SAMPLE_PROFILES: UserProfileRecord[] = [
  {
    userId: "da0bfc1a-59be-5c1c-b70a-b4f270844f35",
    traits: { name: "Журавлева Лида", login: "lzhuravleva@winvestor.ru", admin: false },
  },
  {
    userId: "f79250a1-a1a9-56d6-94b6-e714eeadfdc9",
    traits: { name: "Уметова Екатерина", email: "eumetova@winvestor.ru" },
  },
  {
    userId: "7694874d-8ddd-4150-96a2-b277c94e345b",
    traits: { login: "rmaksutov" },
  },
];

describe("userProfileLink", () => {
  it("extracts display name from traits with sensible fallbacks", () => {
    expect(extractProfileDisplayName("u1", { name: "Alice", login: "alice@co" })).toBe("Alice");
    expect(extractProfileDisplayName("u1", { first_name: "Bob", last_name: "Smith" })).toBe("Bob Smith");
    expect(extractProfileDisplayName("u1", { email: "bob@co" })).toBe("bob@co");
    expect(extractProfileDisplayName("u1", { login: "rmaksutov" })).toBe("rmaksutov");
    expect(extractProfileDisplayName("u1", {})).toBe("u1");
  });

  it("matches AI user_ids by login, email (case-insensitive), or direct UUID", () => {
    const map = matchAiUsersToProfiles(
      [
        "lzhuravleva@winvestor.ru",
        "EUMETOVA@WINVESTOR.RU",
        "da0bfc1a-59be-5c1c-b70a-b4f270844f35",
        "unknown@example.com",
      ],
      SAMPLE_PROFILES
    );

    expect(map.get("lzhuravleva@winvestor.ru")).toEqual({
      rybbit_user_id: "da0bfc1a-59be-5c1c-b70a-b4f270844f35",
      user_display_name: "Журавлева Лида",
    });
    expect(map.get("EUMETOVA@WINVESTOR.RU")).toEqual({
      rybbit_user_id: "f79250a1-a1a9-56d6-94b6-e714eeadfdc9",
      user_display_name: "Уметова Екатерина",
    });
    expect(map.get("da0bfc1a-59be-5c1c-b70a-b4f270844f35")).toEqual({
      rybbit_user_id: "da0bfc1a-59be-5c1c-b70a-b4f270844f35",
      user_display_name: "Журавлева Лида",
    });
    expect(map.has("unknown@example.com")).toBe(false);
  });

  it("collects bidirectional aliases for UUID or login filters", () => {
    const fromUuid = collectProfileAliases("da0bfc1a-59be-5c1c-b70a-b4f270844f35", SAMPLE_PROFILES);
    expect(fromUuid).toContain("da0bfc1a-59be-5c1c-b70a-b4f270844f35");
    expect(fromUuid).toContain("lzhuravleva@winvestor.ru");

    const fromLogin = collectProfileAliases("LZHURAVLEVA@WINVESTOR.RU", SAMPLE_PROFILES);
    expect(fromLogin).toContain("da0bfc1a-59be-5c1c-b70a-b4f270844f35");
    expect(fromLogin).toContain("lzhuravleva@winvestor.ru");
  });

  it("builds ClickHouse IN filter when multiple user aliases are resolved", () => {
    const spec = buildAiOverviewQuery(1, {
      user_ids: ["da0bfc1a-59be-5c1c-b70a-b4f270844f35", "lzhuravleva@winvestor.ru"],
    });
    expect(spec.query).toContain("user_id IN {userIds:Array(String)}");
    expect(spec.params?.userIds).toEqual(["da0bfc1a-59be-5c1c-b70a-b4f270844f35", "lzhuravleva@winvestor.ru"]);
    expect(spec.query).toContain("profiled_generation_ms");

    const ts = buildAiTimeSeriesQuery(1, { bucket: "day" });
    expect(ts.query).toContain("AS generation_ms");
    expect(ts.query).toContain("AS launch_ms");

    const { dataSpec } = buildAiTracesQueries(1, {
      user_ids: ["da0bfc1a-59be-5c1c-b70a-b4f270844f35", "lzhuravleva@winvestor.ru"],
    });
    expect(dataSpec.query).toContain("user_id IN {userIds:Array(String)}");
    expect(dataSpec.query).toContain("profiled_generation_ms");
  });
});

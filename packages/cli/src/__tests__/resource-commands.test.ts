/**
 * The derived resource commands: their names, and the request each one
 * actually makes.
 *
 * The names are a pure function of the operation table, so they are
 * pinned here. A spec refresh that renames an existing command shows up
 * as a diff in this list — which is the point: `codespar sellers status`
 * is in someone's script, and it must not change silently.
 */

import { describe, expect, it, vi, afterEach } from "vitest";
import { CodesparApiError } from "@codespar/sdk";
import { derivedSurface, deriveGroup } from "../surface.js";
import { bindPathParams, parseQuery, runResourceCommand } from "../commands/resource.js";

const AUTH = { apiKey: "csk_test_notreal", baseUrl: "https://api.test.dev" };

function commandNamed(group: string, name: string) {
  const derived = derivedSurface().find((g) => g.spec.name === group);
  const command = derived?.commands.find((c) => c.name === name);
  if (!command) throw new Error(`no derived command ${group} ${name}`);
  return command;
}

function mockFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input: unknown, init: unknown) => {
    calls.push({ url: String(input), init: init as RequestInit });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

const PINNED_COMMANDS = [
  "consumers list → GET /v1/consumers",
  "consumers create → POST /v1/consumers",
  "consumers get → GET /v1/consumers/{id}",
  "consumers update → PATCH /v1/consumers/{id}",
  "consumers mandates-spend → POST /v1/consumers/mandates/{id}/spend",
  "consumers consents → GET /v1/consumers/consents",
  "consumers funding-sources → GET /v1/consumers/funding-sources",
  "consumers list-pix-keys → GET /v1/consumers/{consumerId}/pix-keys",
  "consumers create-pix-keys → POST /v1/consumers/{consumerId}/pix-keys",
  "consumers delete-pix-keys → DELETE /v1/consumers/{consumerId}/pix-keys/{key}",
  "consumers pix-charges → GET /v1/consumers/{consumerId}/pix/charges/{reference}",
  "consumers pix-receivements → GET /v1/consumers/{consumerId}/pix/receivements/{endToEndId}",
  "consumers get-pix-devolutions → GET /v1/consumers/{consumerId}/pix/devolutions/{devolutionId}",
  "consumers fund → GET /v1/consumers/{consumerId}/fund/{txId}",
  "consumers wallet → GET /v1/consumers/{id}/wallet",
  "consumers list-mandates-card → GET /v1/consumers/mandates/{id}/card",
  "consumers delete-mandates-card → DELETE /v1/consumers/mandates/{id}/card",
  "consumers list-receipts → GET /v1/consumers/{consumerId}/receipts",
  "consumers get-receipts → GET /v1/consumers/receipts/{id}",
  "consumers fund-sandbox → POST /v1/consumers/{consumerId}/fund/sandbox",
  "consumers fund-pix-in → POST /v1/consumers/{consumerId}/fund/pix-in",
  "consumers fund-pix-in-settle → POST /v1/consumers/{consumerId}/fund/pix-in/settle",
  "consumers contact-verifications → POST /v1/consumers/{consumerId}/contact-verifications",
  "consumers contact-verifications-verify → POST /v1/consumers/{consumerId}/contact-verifications/{id}/verify",
  "consumers create-pix-devolutions → POST /v1/consumers/{consumerId}/pix/devolutions",
  "consumers mandates-receipts → GET /v1/consumers/mandates/{id}/receipts",
  "consumers receipts-delivery → POST /v1/consumers/receipts/{id}/delivery",
  "consumers mandates → GET /v1/consumers/mandates",
  "consumers mandates-pause → POST /v1/consumers/mandates/{id}/pause",
  "consumers mandates-resume → POST /v1/consumers/mandates/{id}/resume",
  "consumers mandates-revoke → POST /v1/consumers/mandates/{id}/revoke",
  "consumers receipts-document → GET /v1/consumers/receipts/{id}/document",
  "boletos get-subscriptions → GET /v1/consumers/{consumerId}/dda/subscriptions/{document}",
  "boletos delete-subscriptions → DELETE /v1/consumers/{consumerId}/dda/subscriptions/{document}",
  "boletos list → GET /v1/consumers/{consumerId}/dda/boletos",
  "boletos create-subscriptions → POST /v1/consumers/{consumerId}/dda/subscriptions",
  "sellers create → POST /v1/sellers",
  "sellers get → GET /v1/sellers/{sellerId}",
  "sellers status → GET /v1/sellers/{sellerId}/status",
  "sellers pending-settlement → GET /v1/sellers/{sellerId}/pending-settlement",
  "sellers custody → GET /v1/sellers/{sellerId}/custody",
  "sellers ledger → GET /v1/sellers/{sellerId}/ledger",
  "mcp-servers validate → POST /v1/mcp-servers/validate",
  "mcp-servers list → GET /v1/mcp-servers",
  "mcp-servers create → POST /v1/mcp-servers",
  "mcp-servers get → GET /v1/mcp-servers/{id}",
  "mcp-servers delete → DELETE /v1/mcp-servers/{id}",
  "mcp-servers update → PATCH /v1/mcp-servers/{id}",
  "mcp-servers tools → PATCH /v1/mcp-servers/{id}/tools/{tool}",
  "wallets list → GET /v1/wallets",
  "wallets create → POST /v1/wallets",
  "wallets get → GET /v1/wallets/{id}",
  "wallets list-ledger → GET /v1/wallets/{id}/ledger",
  "wallets list-funding-sources → GET /v1/wallets/{id}/funding-sources",
  "wallets execute → POST /v1/wallets/{id}/execute",
  "wallets list-recon-anomalies → GET /v1/wallets/{id}/recon-anomalies",
  "wallets receive → GET /v1/wallets/{id}/receive",
  "wallets custody → GET /v1/wallets/{id}/custody",
  "wallets transfer → POST /v1/wallets/{id}/transfer",
  "triggers list → GET /v1/webhook-endpoints",
  "triggers create → POST /v1/webhook-endpoints",
  "triggers get → GET /v1/webhook-endpoints/{id}",
  "triggers delete → DELETE /v1/webhook-endpoints/{id}",
  "triggers update → PATCH /v1/webhook-endpoints/{id}",
  "triggers test-fire → POST /v1/webhook-endpoints/{id}/test-fire",
  "triggers rotate-secret → POST /v1/webhook-endpoints/{id}/rotate-secret",
  "triggers list-deliveries → GET /v1/webhook-endpoints/{id}/deliveries",
  "triggers get-deliveries → GET /v1/webhook-endpoints/{id}/deliveries/{delivery_id}",
  "triggers dlq → GET /v1/webhook-endpoints/{id}/dlq",
  "triggers retry-pending → POST /v1/webhook-endpoints/retry-pending",
  "triggers deliveries-redeliver → POST /v1/webhook-endpoints/deliveries/{delivery_id}/redeliver",
  "charges list → GET /v1/charges",
  "charges create → POST /v1/charges",
  "charges get → GET /v1/charges/{chargeId}",
  "charges cancel → POST /v1/charges/{chargeId}/cancel",
  "charges sandbox-pay → POST /v1/charges/{chargeId}/sandbox/pay",
  "consents create → POST /v1/consents",
  "consents init → POST /v1/consents/init",
  "consents get → GET /v1/consents/{token}",
  "consents submit → POST /v1/consents/{token}/submit",
  "consumer-payments execute → POST /v1/consumer-payments/execute",
  "consumer-payments execute-stream → POST /v1/consumer-payments/execute-stream",
  "catalog search → POST /v1/tools/search",
  "payables list → GET /v1/payables",
  "payables create → POST /v1/payables",
  "payables documents → POST /v1/payables/documents",
  "payables counts → GET /v1/payables/counts",
  "payables get → GET /v1/payables/{payableId}",
  "payables review → POST /v1/payables/{payableId}/review",
  "payables pay → POST /v1/payables/{payableId}/pay",
  "payables files → POST /v1/payables/files",
  "payables files-authorizations → POST /v1/payables/files/authorizations",
  "payables create-batches → POST /v1/payables/batches",
  "payables get-batches → GET /v1/payables/batches/{batchId}",
  "payables update-batches-items → PATCH /v1/payables/batches/{batchId}/items/{itemId}",
  "payables create-batches-items → POST /v1/payables/batches/{batchId}/items",
  "payables batches-pay → POST /v1/payables/batches/{batchId}/pay",
  "payables batches-discard → POST /v1/payables/batches/{batchId}/discard",
  "test charges-pay → POST /v1/test/charges/{chargeId}/pay",
  "test charges-scenarios → POST /v1/test/charges/{chargeId}/scenarios",
  "test fund → POST /v1/test/fund",
  "test pix-in → POST /v1/test/pix-in",
  "test settle-pix-in → POST /v1/test/settle-pix-in",
  "account balances → GET /v1/account/balances",
  "account ledger → GET /v1/account/ledger",
  "account summary → GET /v1/account/summary",
  "account agent-activity → GET /v1/account/agent-activity",
  "account spenders → GET /v1/account/spenders",
  "account payments → GET /v1/account/payments",
  "account sessions → GET /v1/account/sessions",
  "account test-balance → GET /v1/account/test-balance",
  "account statement → GET /v1/account/statement",
  "account pix-qr → GET /v1/account/pix-qr",
  "gate stats → GET /v1/gate/stats",
  "meters list → GET /v1/meters",
  "meters create → POST /v1/meters",
  "meters cycle → GET /v1/meters/cycle",
  "meters get → GET /v1/meters/{meterId}",
  "meters usage → GET /v1/meters/{meterId}/usage",
  "meters events → GET /v1/meters/{meterId}/events",
  "meters list-statements → GET /v1/meters/statements",
  "meters get-statements → GET /v1/meters/statements/{statementId}",
  "meters adjustments → GET /v1/meters/adjustments",
  "meter-events create → POST /v1/meter-events",
  "onboarding list → GET /v1/onboarding",
  "onboarding list-first-receive → GET /v1/onboarding/first-receive",
  "onboarding create-first-receive → POST /v1/onboarding/first-receive",
  "ofb get-consents → GET /v1/ofb/consents/{id}",
  "ofb list-sweeping-consents → GET /v1/ofb/sweeping/consents",
  "ofb create-sweeping-consents → POST /v1/ofb/sweeping/consents",
  "ofb get-sweeping-consents → GET /v1/ofb/sweeping/consents/{id}",
  "ofb sweeping-consents-revoke → POST /v1/ofb/sweeping/consents/{id}/revoke",
  "ofb list-sweeping-pulls → GET /v1/ofb/sweeping/pulls",
  "ofb create-sweeping-pulls → POST /v1/ofb/sweeping/pulls",
  "ofb get-sweeping-pulls → GET /v1/ofb/sweeping/pulls/{id}",
  "ofb list-jsr-enrollments → GET /v1/ofb/jsr/enrollments",
  "ofb create-jsr-enrollments → POST /v1/ofb/jsr/enrollments",
  "ofb get-jsr-enrollments → GET /v1/ofb/jsr/enrollments/{id}",
  "ofb jsr-enrollments-revoke → POST /v1/ofb/jsr/enrollments/{id}/revoke",
  "ofb list-jsr-payments → GET /v1/ofb/jsr/payments",
  "ofb create-jsr-payments → POST /v1/ofb/jsr/payments",
  "ofb get-jsr-payments → GET /v1/ofb/jsr/payments/{id}",
  "ofb create-consents → POST /v1/ofb/consents",
  "ofb consents-callback → POST /v1/ofb/consents/{id}/callback",
  "ofb consents-refresh-statement → POST /v1/ofb/consents/{id}/refresh-statement",
  "ofb consents-revoke → POST /v1/ofb/consents/{id}/revoke",
  "webhook-deliveries list → GET /v1/webhook-deliveries",
  "shop create-purchases → POST /v1/shop/agent/purchases",
  "shop get-purchases → GET /v1/shop/agent/purchases/{id}",
  "shop create-research → POST /v1/shop/agent/research",
  "shop get-research → GET /v1/shop/agent/research/{id}",
  "shop create-data-calls → POST /v1/shop/agent/data-calls",
  "shop get-data-calls → GET /v1/shop/agent/data-calls/{id}",
  "shop data-calls-execute → POST /v1/shop/agent/data-calls/{id}/execute",
  "shop offers-image → GET /v1/shop/agent/offers/{id}/image/{n}",
  "shop capabilities → GET /v1/shop/agent/capabilities",
  "shop instruments → GET /v1/shop/agent/instruments",
  "collect list-links → GET /v1/collect/links",
  "collect create-links → POST /v1/collect/links",
  "collect list-receivers-default → GET /v1/collect/receivers/default",
  "collect set-receivers-default → PUT /v1/collect/receivers/default",
  "collect receivers → GET /v1/collect/receivers",
  "collect links-stats → GET /v1/collect/links/stats",
  "collect get-links → GET /v1/collect/links/{linkId}",
  "collect update-links → PATCH /v1/collect/links/{linkId}",
  "collect links-draft → PUT /v1/collect/links/{linkId}/draft",
  "collect links-publish → POST /v1/collect/links/{linkId}/publish",
  "collect links-pause → POST /v1/collect/links/{linkId}/pause",
  "collect links-resume → POST /v1/collect/links/{linkId}/resume",
  "collect list-links-attempts → GET /v1/collect/links/{linkId}/attempts",
  "collect create-links-attempts → POST /v1/collect/links/{linkId}/attempts",
  "collect list-attempts → GET /v1/collect/attempts",
  "collect links-payments → GET /v1/collect/links/{linkId}/payments",
  "collect links-archive → POST /v1/collect/links/{linkId}/archive",
  "collect attempts-test-pay → POST /v1/collect/attempts/{attemptId}/test-pay",
  "collect attempts-artifact → GET /v1/collect/attempts/{attemptId}/artifact",
  "collect get → GET /v1/collect/{linkId}",
  "collect create-attempts → POST /v1/collect/{linkId}/attempts",
  "collect links-refunds → GET /v1/collect/links/{linkId}/refunds",
  "collect payments-refund → POST /v1/collect/payments/{paymentId}/refund",
  "collect payments-honor → POST /v1/collect/payments/{paymentId}/honor",
  "collect links-subscriptions → GET /v1/collect/links/{linkId}/subscriptions",
  "collect get-subscriptions → GET /v1/collect/subscriptions/{subscriptionId}",
  "collect subscriptions-cancel → POST /v1/collect/subscriptions/{subscriptionId}/cancel",
  "collect subscriptions-test-pay → POST /v1/collect/subscriptions/{subscriptionId}/test-pay",
  "collect create-subscriptions → POST /v1/collect/{linkId}/subscriptions/{subscriptionId}",
  "paywalls list → GET /v1/paywalls",
  "paywalls create → POST /v1/paywalls",
  "paywalls get → GET /v1/paywalls/{id}",
  "paywalls delete → DELETE /v1/paywalls/{id}",
  "paywalls update → PATCH /v1/paywalls/{id}",
  "paywalls stats → GET /v1/paywalls/{id}/stats",
  "payment-links list → GET /v1/payment-links",
  "payment-links create → POST /v1/payment-links",
  "payment-links stats → GET /v1/payment-links/stats",
  "payment-links payments → GET /v1/payment-links/{id}/payments",
  "payment-links get → GET /v1/payment-links/{id}",
  "payment-links delete → DELETE /v1/payment-links/{id}",
  "payment-links update → PATCH /v1/payment-links/{id}",
  "integrations card-issuing → GET /v1/integrations/card-issuing",
];


describe("derived resource commands", () => {
  it("are exactly these, with exactly these requests behind them", () => {
    const actual = derivedSurface().flatMap(({ spec, commands }) =>
      commands.map((c) => `${spec.name} ${c.name} \u2192 ${c.method.toUpperCase()} ${c.path}`),
    );
    expect(actual).toEqual(PINNED_COMMANDS);
  });

  it("names a subcommand after the verb alone when it has no literal suffix", () => {
    expect(commandNamed("wallets", "list").path).toBe("/v1/wallets");
    expect(commandNamed("wallets", "get").params).toEqual(["id"]);
  });

  it("disambiguates a shared suffix with the verb, and leaves a unique one bare", () => {
    expect(commandNamed("triggers", "list-deliveries").path).toBe(
      "/v1/webhook-endpoints/{id}/deliveries",
    );
    expect(commandNamed("triggers", "get-deliveries").path).toBe(
      "/v1/webhook-endpoints/{id}/deliveries/{delivery_id}",
    );
    expect(commandNamed("triggers", "dlq").method).toBe("get");
  });

  it("keeps the parameters a nested group's prefix passes over", () => {
    // `boletos` hangs off /v1/consumers/{consumerId}/dda: dropping
    // consumerId would leave a command that cannot name a consumer.
    expect(commandNamed("boletos", "list").params).toEqual(["consumerId"]);
    expect(commandNamed("boletos", "get-subscriptions").params).toEqual([
      "consumerId",
      "document",
    ]);
  });

  it("carries the query parameters the document marks required, and only those", () => {
    // GET /v1/consumers/{consumerId}/dda/boletos requires the date window: the row has to say
    // so before the wire does (the 25/10/2026 lesson of `shop instruments`).
    expect(commandNamed("boletos", "list").requiredQuery).toEqual(["from_date", "to_date"]);
    // Shop v0.3 (enterprise #2239): the card list is the authenticated person's
    // own, and `owner` is deprecated and optional, so the row requires nothing.
    expect(commandNamed("shop", "instruments").requiredQuery).toEqual([]);
    // Positive control: a command whose operation declares no required query
    // carries an empty list, so the help line does not appear everywhere.
    expect(commandNamed("shop", "get-purchases").requiredQuery).toEqual([]);
    expect(commandNamed("wallets", "list").requiredQuery).toEqual([]);
  });

  it("derives nothing for a prefix the document does not declare", () => {
    const empty = deriveGroup(
      { name: "ghost", prefix: "/v1/ghost", description: "not served" },
      undefined,
      [{ name: "ghost", prefix: "/v1/ghost", description: "not served" }],
    );
    expect(empty.commands).toEqual([]);
  });
});

describe("argument binding", () => {
  it("maps positionals onto path parameters in path order", () => {
    expect(
      bindPathParams({ path: "/v1/a/{x}/b/{y}", params: ["x", "y"] }, ["one", "two"]),
    ).toEqual({ x: "one", y: "two" });
  });

  it("refuses the wrong number of positionals, and an empty one", () => {
    expect(() => bindPathParams({ path: "/v1/a/{x}", params: ["x"] }, [])).toThrow(
      /takes 1 argument/,
    );
    expect(() => bindPathParams({ path: "/v1/a/{x}", params: ["x"] }, [""])).toThrow(
      /must not be empty/,
    );
  });

  it("parses --query pairs and collects repeats", () => {
    expect(parseQuery(["status=active", "tag=a", "tag=b"])).toEqual({
      status: "active",
      tag: ["a", "b"],
    });
    expect(() => parseQuery(["novalue"])).toThrow(/key=value/);
  });
});

describe("dispatch", () => {
  it("sends the operation's method, expanded path, query and auth", async () => {
    const calls = mockFetch(200, { data: [{ id: "slr_0000", status: "approved" }] });
    await runResourceCommand(commandNamed("sellers", "status"), {
      ...AUTH,
      args: ["slr_0000"],
      query: ["expand=ledger"],
      json: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.test.dev/v1/sellers/slr_0000/status?expand=ledger");
    expect(calls[0]!.init.method).toBe("GET");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      "Bearer csk_test_notreal",
    );
  });

  it("sends --input as the request body when the operation declares one", async () => {
    const calls = mockFetch(201, { id: "trg_0000" });
    await runResourceCommand(commandNamed("triggers", "create"), {
      ...AUTH,
      args: [],
      query: [],
      input: '{"url":"https://example.test/hook","events":["payment.settled"]}',
      json: true,
    });
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      url: "https://example.test/hook",
      events: ["payment.settled"],
    });
  });

  it("refuses a body on an operation that declares none, before any request", async () => {
    const calls = mockFetch(200, {});
    await expect(
      runResourceCommand(commandNamed("sellers", "status"), {
        ...AUTH,
        args: ["slr_0000"],
        query: [],
        input: "{}",
      }),
    ).rejects.toThrow(/declares no request body/);
    expect(calls).toEqual([]);
  });

  it("scopes to the project when one is configured", async () => {
    const calls = mockFetch(200, {});
    await runResourceCommand(commandNamed("wallets", "list"), {
      ...AUTH,
      project: "prj_abcdefghij123456",
      args: [],
      query: [],
      json: true,
    });
    expect((calls[0]!.init.headers as Record<string, string>)["x-codespar-project"]).toBe(
      "prj_abcdefghij123456",
    );
  });

  it("surfaces the API's own error instead of inventing a result", async () => {
    mockFetch(404, { error: { code: "not_found", message: "wallet wal_0000 not found" } });
    await expect(
      runResourceCommand(commandNamed("wallets", "get"), {
        ...AUTH,
        args: ["wal_0000"],
        query: [],
        json: true,
      }),
    ).rejects.toBeInstanceOf(CodesparApiError);
  });
});

describe("api-tenancy#2: operations no API key can perform are not offered", () => {
  it("no derived command targets an administrative operation, and the neighbours keep their names", async () => {
    const { KEY_REFUSED_OPERATIONS } = await import("../surface.js");
    const all = derivedSurface().flatMap((g) => g.commands.map((c) => `${c.method} ${c.path}`));
    for (const op of KEY_REFUSED_OPERATIONS) expect(all).not.toContain(op);
    const wallets = derivedSurface().find((g) => g.spec.name === "wallets")!;
    // Named before the removal: the read keeps the name it had beside the write.
    expect(wallets.commands.map((c) => c.name)).toContain("list-ledger");
    expect(wallets.commands.map((c) => c.name)).not.toContain("create-ledger");
  });
});

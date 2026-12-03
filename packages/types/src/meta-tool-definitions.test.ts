import { describe, it, expect } from "vitest";
import {
  SHARED_META_TOOL_DEFINITIONS,
  contractOf,
  type MetaToolInputSchema,
  type SharedMetaToolDefinition,
} from "./meta-tool-definitions.js";
import {
  definitionViolations,
  sharedDefinitionConformanceReasons,
  type AgentFacingToolShape,
} from "./meta-tool-definition-conformance.js";
import type {
  CardArgs,
  CardControlReason,
  CardCurrency,
  CardIssuer,
  ChargeArgs,
  KycArgs,
  LedgerArgs,
  PayArgs,
  PayBankAccountRecipient,
  ShipArgs,
  ShopArgs,
} from "./types.js";

const ALL = Object.values(SHARED_META_TOOL_DEFINITIONS) as SharedMetaToolDefinition[];

/** Tools whose input schema is an empty object by design (no arguments). */
const NO_ARG_TOOLS = new Set(["codespar_get_started"]);

function defWith(overrides: {
  name?: string;
  description?: string;
  input_schema: MetaToolInputSchema;
  contract?: SharedMetaToolDefinition["contract"];
}): SharedMetaToolDefinition {
  return {
    name: overrides.name ?? "codespar_fake",
    description: overrides.description ?? "A fabricated definition for tripwire tests.",
    input_schema: overrides.input_schema,
    contract: overrides.contract ?? contractOf(overrides.input_schema),
  };
}

describe("shared meta-tool definitions", () => {
  it("publishes ALL fifteen meta-tools keyed by wire name (ent#933: was 3 of 15)", () => {
    expect(Object.keys(SHARED_META_TOOL_DEFINITIONS).sort()).toEqual([
      "codespar_card",
      "codespar_charge",
      "codespar_checkout",
      "codespar_crypto_pay",
      "codespar_discover",
      "codespar_get_started",
      "codespar_invoice",
      "codespar_kyc",
      "codespar_ledger",
      "codespar_manage_connections",
      "codespar_notify",
      "codespar_pay",
      "codespar_ship",
      "codespar_shop",
      "codespar_wallet",
    ]);
  });

  it.each(ALL)("$name carries name, description, input_schema, and contract — all well-formed", (def) => {
    expect(def.name).toMatch(/^codespar_[a-z][a-z_]*$/);
    expect(def.description.length).toBeGreaterThan(0);
    expect(def.input_schema.type).toBe("object");
    if (!NO_ARG_TOOLS.has(def.name)) {
      expect(Object.keys(def.input_schema.properties).length).toBeGreaterThan(0);
      expect(def.contract.properties.length).toBeGreaterThan(0);
    }
    // the map key is the wire name
    expect(SHARED_META_TOOL_DEFINITIONS[def.name as keyof typeof SHARED_META_TOOL_DEFINITIONS]).toBe(def);
  });

  it.each(ALL)(
    "$name passes the full definition check: contract matches schema, enums are visible in prose, no ghost rails",
    (def) => {
      const violations = definitionViolations(def);
      expect(violations.map((v) => `[${v.code}] ${v.detail}`).join("; ")).toBe("");
    },
  );

  it("codespar_pay publishes the ent#932 vocabulary: pix/card/boleto/wire, no sepa/usdc/ted", () => {
    const pay = SHARED_META_TOOL_DEFINITIONS.codespar_pay;
    // The rail vocabulary is a STRUCTURED enum, not prose — pinned exactly.
    expect(pay.input_schema.properties.method!.enum).toEqual(["pix", "card", "boleto", "wire"]);
    expect(pay.contract.enums?.method).toEqual(["pix", "card", "boleto", "wire"]);
    // The shared baseline action vocabulary (managed-only extras like
    // boleto_quote and the DICT lifecycle are deliberately NOT here).
    expect(pay.input_schema.properties.action!.enum).toEqual(["pay", "status"]);
    expect(pay.input_schema.required).toEqual(["action"]);
    // The shared property surface, pinned: adding or dropping one is a
    // contract change, not a drive-by.
    expect(Object.keys(pay.input_schema.properties)).toEqual([
      "action",
      "amount",
      "currency",
      "country",
      "method",
      "recipient",
      "copia_e_cola",
      "consumer_id",
      "checkout_session_id",
      "description",
      "mandateId",
      "payment_id",
      "linha_digitavel",
      "idempotency_key",
      "obligation_reference",
    ]);
  });

  it("codespar_pay publishes obligation_reference as an OPTIONAL bounded string with its conflict and replay semantics", () => {
    // The managed runtime keeps an optional obligation reference (an invoice or
    // installment) per organization, project and mandate agent: the same one
    // answers the original payment, a different amount or payee is refused.
    // `codespar pay --arg` only accepts names this definition publishes.
    const pay = SHARED_META_TOOL_DEFINITIONS.codespar_pay;
    const ref = pay.input_schema.properties.obligation_reference;
    expect(ref?.type).toBe("string");
    expect(ref?.enum).toBeUndefined();
    // The bounds are stated, not encoded as JSON Schema keywords the strict
    // tool modes do not all accept; the runtime enforces them.
    expect(ref?.description).toMatch(/1 to 128 characters, no control characters/);
    expect(ref?.description).toContain("obligation_reference_conflict");
    expect(ref?.description).toContain("obligation_reference_unsupported");
    expect(ref?.description).toMatch(/ORIGINAL payment/);
    expect(pay.contract.properties).toContain("obligation_reference");
    expect(pay.contract.required).not.toContain("obligation_reference");

    const args: PayArgs = {
      amount: 12500,
      currency: "BRL",
      description: "Invoice 2026-00001, installment 2",
      method: "pix",
      obligation_reference: "INV-2026-00001/2",
    };
    expect(args.obligation_reference).toBe("INV-2026-00001/2");
  });

  it("codespar_pay publishes idempotency_key as an OPTIONAL string (codespar-enterprise#1752)", () => {
    // The managed runtime refuses a boleto pay without the key
    // (boleto_idempotency_key_required). `codespar pay --arg` only accepts
    // names this definition publishes, so a key the runtime requires but the
    // shared contract hides is a key the CLI caller cannot send. Optional in
    // the schema: the flat schema cannot say "required when method=boleto",
    // and every other rail and action must keep working without it.
    const pay = SHARED_META_TOOL_DEFINITIONS.codespar_pay;
    const key = pay.input_schema.properties.idempotency_key;
    expect(key?.type).toBe("string");
    expect(key?.enum).toBeUndefined();
    expect(key?.description).toMatch(/REQUIRED when method=boleto/);
    expect(key?.description).toContain("boleto_idempotency_key_required");
    expect(pay.contract.properties).toContain("idempotency_key");
    expect(pay.contract.required).not.toContain("idempotency_key");

    // And the TypeScript side carries it, so an SDK caller can pass it typed.
    const args: PayArgs = {
      amount: 12500,
      currency: "BRL",
      description: "Conta de luz",
      method: "boleto",
      linha_digitavel: "34191790010104351004791020150008291070026000",
      idempotency_key: "boleto-2026-09-26-001",
    };
    expect(args.idempotency_key).toBe("boleto-2026-09-26-001");
  });

  it("codespar_pay publishes the recipient-as-object capability STRUCTURALLY (ent#933 drift 1, core#128)", () => {
    // The runtime accepts `recipient` as a bank-account OBJECT (manual Pix
    // cash-out to a destination with no registered key). This used to be
    // published in prose only, under `type: "string"` — a schema that
    // contradicted its own description, so a client enforcing the schema
    // rejected the correct call (core#128). The capability is now in the
    // schema itself, which is what a validator reads.
    const recipient = SHARED_META_TOOL_DEFINITIONS.codespar_pay.input_schema.properties.recipient!;

    // No single type: the contradiction was declaring one.
    expect(recipient.type).toBeUndefined();
    expect(recipient.anyOf).toHaveLength(2);

    const branches = recipient.anyOf!;
    const asString = branches.find((b) => b.type === "string");
    const asObject = branches.find((b) => b.type === "object");
    expect(asString, "the Pix-key form must stay a declared branch").toBeDefined();
    expect(asObject, "the bank-account form must be a declared branch").toBeDefined();

    // Field for field, in the schema — not in a sentence.
    expect(Object.keys(asObject!.properties ?? {}).sort()).toEqual([
      "account",
      "account_type",
      "bank",
      "branch",
      "name",
      "tax_id",
    ]);
    for (const field of Object.values(asObject!.properties ?? {})) {
      expect(field.type).toBe("string");
    }

    // The prose still has to lead a reader to the object form; it just is no
    // longer the only place the form exists.
    expect(recipient.description).toMatch(/object with bank-account details/i);
  });

  it("codespar_wallet and codespar_kyc have published definitions with their vocabularies (ent#933 drift 3)", () => {
    // The two tools the audit named as having NO published definition at all.
    const wallet = SHARED_META_TOOL_DEFINITIONS.codespar_wallet;
    expect(wallet.input_schema.properties.action!.enum).toEqual(["balance", "statement", "receive"]);
    expect(wallet.input_schema.required).toEqual(["action"]);

    const kyc = SHARED_META_TOOL_DEFINITIONS.codespar_kyc;
    expect(kyc.input_schema.properties.check_type!.enum).toEqual([
      "identity",
      "document",
      "risk-score",
      "sanctions",
      "onboarding",
      "onboarding-business",
      "status",
    ]);
    expect(kyc.input_schema.required).toEqual(["buyer", "check_type"]);
  });
});

describe("definitionViolations tripwires (the checks must FAIL on the drift they claim to catch)", () => {
  it("prose advertising a retired rail fails, even though the structural surface is clean", () => {
    const def = defWith({
      input_schema: {
        type: "object",
        properties: {
          method: { type: "string", description: "Payment method: pix, sepa", enum: ["pix"] },
        },
        required: ["method"],
      },
    });
    const violations = definitionViolations(def);
    expect(violations.some((v) => v.code === "ghost-rail" && v.detail.includes('"sepa"'))).toBe(true);
  });

  it("the pre-#932 published pay prose (usdc + sepa rails) would have been flagged", () => {
    // Regression pin: this is the EXACT drift the audit found — the old
    // published codespar_pay advertised rails in prose that routed nowhere,
    // and the old conformance check ('structural, not prose') stayed green.
    const def = defWith({
      name: "codespar_pay",
      input_schema: {
        type: "object",
        properties: {
          method: {
            type: "string",
            description:
              "Payment method: pix, card, usdc, boleto, sepa, wire. method=boleto pays/settles an EXISTING boleto (provide linha_digitavel); it does not issue new boleto charges.",
          },
        },
      },
    });
    const violations = definitionViolations(def);
    expect(violations.some((v) => v.detail.includes('"sepa"'))).toBe(true);
    expect(violations.some((v) => v.detail.includes('"usdc"'))).toBe(true);
  });

  it("usdc inside a codespar_crypto_pay redirect sentence passes (positive control)", () => {
    const def = defWith({
      input_schema: {
        type: "object",
        properties: {
          method: {
            type: "string",
            description: "Payment method: pix. For USDC or any on-chain settlement use codespar_crypto_pay.",
            enum: ["pix"],
          },
        },
      },
    });
    expect(definitionViolations(def)).toEqual([]);
  });

  it("usdc owned by a structured enum passes (positive control: the crypto tool names its own rail)", () => {
    const def = defWith({
      input_schema: {
        type: "object",
        properties: {
          currency: { type: "string", description: "Crypto currency code: USDC, USDT", enum: ["USDC", "USDT"] },
        },
      },
    });
    expect(definitionViolations(def)).toEqual([]);
  });

  it("an enum value invisible in the property's prose fails (schema and prose must agree)", () => {
    const def = defWith({
      input_schema: {
        type: "object",
        properties: {
          action: { type: "string", description: "balance | statement", enum: ["balance", "statement", "receive"] },
        },
      },
    });
    const violations = definitionViolations(def);
    expect(violations.some((v) => v.code === "enum-prose" && v.detail.includes('"receive"'))).toBe(true);
  });

  it("a hand-drifted contract fails: schema enum not mirrored, phantom property, phantom vocabulary", () => {
    const schema: MetaToolInputSchema = {
      type: "object",
      properties: {
        action: { type: "string", description: "a | b", enum: ["a", "b"] },
      },
      required: ["action"],
    };
    const def = defWith({
      input_schema: schema,
      contract: {
        properties: ["action", "phantom"],
        required: ["action"],
        enums: { phantom: ["x"] },
      },
    });
    const violations = definitionViolations(def).filter((v) => v.code === "contract-drift");
    expect(violations.some((v) => v.detail.includes("contract.properties"))).toBe(true);
    expect(violations.some((v) => v.detail.includes('schema enum on "action" is not mirrored'))).toBe(true);
    expect(violations.some((v) => v.detail.includes('contract.enums["phantom"]'))).toBe(true);
  });
});

describe("sharedDefinitionConformanceReasons (the cross-runtime comparator sees enums and embedded shapes)", () => {
  const shared = SHARED_META_TOOL_DEFINITIONS.codespar_pay;

  /** A runtime tool that mirrors the shared definition exactly. */
  function conformingTool(): AgentFacingToolShape {
    return {
      name: shared.name,
      description: shared.description,
      input_schema: {
        type: "object",
        properties: JSON.parse(JSON.stringify(shared.input_schema.properties)) as Record<string, unknown>,
        required: [...(shared.input_schema.required ?? [])],
      },
    };
  }

  it("a mirroring runtime tool passes with zero reasons (positive control)", () => {
    expect(sharedDefinitionConformanceReasons(conformingTool(), shared)).toEqual([]);
  });

  it("a runtime that flattens a published union back to one type is reported (core#128)", () => {
    // The regression this guards is the original defect: `recipient` declared
    // `type: "string"` while the contract wanted an object too. A comparator
    // that read the raw `type` field would call these EQUAL once both sides
    // went to `anyOf` (both `undefined`), and would say nothing when one side
    // flattened back.
    const tool = conformingTool();
    tool.input_schema.properties.recipient = {
      type: "string",
      description: "EITHER a Pix key OR an object with bank-account details",
    };
    const reasons = sharedDefinitionConformanceReasons(tool, shared);
    expect(reasons.some((r) => r.includes('property "recipient" type'))).toBe(true);
    // And the message has to name both shapes, or the reader cannot tell which
    // side moved.
    expect(reasons.find((r) => r.includes("recipient"))).toMatch(/anyOf\(/);
  });

  it("a union whose branches are written in another order still conforms", () => {
    // A union is a set. Reordering the branches changes no contract, and a
    // gate that reddens on reordering is a gate people learn to ignore.
    const tool = conformingTool();
    const recipient = tool.input_schema.properties.recipient as {
      anyOf: unknown[];
    };
    recipient.anyOf = [...recipient.anyOf].reverse();
    expect(sharedDefinitionConformanceReasons(tool, shared)).toEqual([]);
  });

  it("a runtime that drops a field from the union's object branch is reported", () => {
    const tool = conformingTool();
    const recipient = tool.input_schema.properties.recipient as {
      anyOf: Array<{ type?: string; properties?: Record<string, unknown> }>;
    };
    const objectBranch = recipient.anyOf.find((b) => b.type === "object")!;
    delete objectBranch.properties!.tax_id;
    const reasons = sharedDefinitionConformanceReasons(tool, shared);
    expect(reasons.some((r) => r.includes("recipient"))).toBe(true);
  });

  it("an allowlisted extra property passes; an unlisted one fails", () => {
    const tool = conformingTool();
    tool.input_schema.properties.expected_amount_minor = { type: "number", description: "managed-only" };
    expect(
      sharedDefinitionConformanceReasons(tool, shared, new Set(["expected_amount_minor"])),
    ).toEqual([]);
    expect(
      sharedDefinitionConformanceReasons(tool, shared).some((r) =>
        r.includes("expected_amount_minor"),
      ),
    ).toBe(true);
  });

  it("a missing shared property and a divergent property type fail", () => {
    const missing = conformingTool();
    delete (missing.input_schema.properties as Record<string, unknown>).recipient;
    expect(
      sharedDefinitionConformanceReasons(missing, shared).some((r) => r.includes("missing shared properties [recipient]")),
    ).toBe(true);

    const flipped = conformingTool();
    (flipped.input_schema.properties.amount as { type: string }).type = "string";
    expect(
      sharedDefinitionConformanceReasons(flipped, shared).some((r) => r.includes('property "amount" type')),
    ).toBe(true);
  });

  it("a runtime enum that DROPS a shared vocabulary value fails (ent#933: vocabularies are compared, not prose-trusted)", () => {
    const tool = conformingTool();
    (tool.input_schema.properties.method as { enum: string[] }).enum = ["pix", "card", "boleto"]; // drops wire
    expect(
      sharedDefinitionConformanceReasons(tool, shared).some((r) =>
        r.includes('property "method" enum drops shared values [wire]'),
      ),
    ).toBe(true);
  });

  it("a runtime enum that EXTENDS the shared vocabulary passes (managed runtimes may extend, never shrink)", () => {
    const tool = conformingTool();
    const action = tool.input_schema.properties.action as { enum: string[]; description: string };
    action.enum = [...action.enum, "boleto_quote"];
    action.description += " | boleto_quote (managed-only)";
    expect(sharedDefinitionConformanceReasons(tool, shared)).toEqual([]);
  });

  it("runtime prose that HIDES a shared vocabulary value fails", () => {
    const tool = conformingTool();
    const method = tool.input_schema.properties.method as { description: string };
    method.description = "Payment method: pix, card, boleto."; // prose hides wire
    expect(
      sharedDefinitionConformanceReasons(tool, shared).some((r) =>
        r.includes('property "method" prose hides the shared vocabulary value "wire"'),
      ),
    ).toBe(true);
  });

  it("runtime prose advertising a retired rail fails — the pre-#932 TED-in-recipient drift is now caught", () => {
    const tool = conformingTool();
    const recipient = tool.input_schema.properties.recipient as { description: string };
    recipient.description += " Also accepts a TED bank transfer destination.";
    expect(
      sharedDefinitionConformanceReasons(tool, shared).some((r) => r.includes('"ted"')),
    ).toBe(true);
  });

  it("a shared embedded shape must be honored: missing or type-divergent nested property fails", () => {
    const cryptoShared = SHARED_META_TOOL_DEFINITIONS.codespar_crypto_pay;
    const tool: AgentFacingToolShape = {
      name: cryptoShared.name,
      input_schema: {
        type: "object",
        properties: JSON.parse(JSON.stringify(cryptoShared.input_schema.properties)) as Record<string, unknown>,
        required: [...(cryptoShared.input_schema.required ?? [])],
      },
    };
    expect(sharedDefinitionConformanceReasons(tool, cryptoShared)).toEqual([]);

    const counterparty = tool.input_schema.properties.counterparty as {
      properties?: Record<string, unknown>;
    };
    delete counterparty.properties;
    expect(
      sharedDefinitionConformanceReasons(tool, cryptoShared).some((r) =>
        r.includes('property "counterparty" is missing the embedded property "country"'),
      ),
    ).toBe(true);
  });
});

describe("wire-shape arg unions match the published definition vocabularies (ent#933)", () => {
  /**
   * Two-sided pin. The `Record<Union, true>` literal fails to COMPILE (the
   * typecheck task) when the TS union in types.ts gains or loses a value
   * relative to the keys written here, and the runtime assertion fails when
   * the published structured enum drifts from those same keys — so the
   * union a TypeScript consumer types against and the enum an agent is
   * shown cannot disagree silently in either direction. This is the check
   * that would have caught PayArgs advertising "wallet" (charge's
   * vocabulary) while hiding "wire", and KycArgs hiding the onboarding /
   * onboarding-business / status rails.
   */
  function pinned<T extends string>(union: Record<T, true>): string[] {
    return Object.keys(union).sort();
  }

  it("PayArgs.method == codespar_pay method enum (ent#932: pix/card/boleto/wire)", () => {
    const union: Record<NonNullable<PayArgs["method"]>, true> = {
      pix: true,
      card: true,
      boleto: true,
      wire: true,
    };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_pay.input_schema.properties.method!.enum!].sort(),
    );
  });

  it("ChargeArgs.method == codespar_charge method enum (wallet included)", () => {
    const union: Record<ChargeArgs["method"], true> = {
      pix: true,
      boleto: true,
      card: true,
      wallet: true,
    };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_charge.input_schema.properties.method!.enum!].sort(),
    );
  });

  it("KycArgs.check_type == codespar_kyc check_type enum (onboarding rails included)", () => {
    const union: Record<KycArgs["check_type"], true> = {
      identity: true,
      document: true,
      "risk-score": true,
      sanctions: true,
      onboarding: true,
      "onboarding-business": true,
      status: true,
    };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_kyc.input_schema.properties.check_type!.enum!].sort(),
    );
  });

  it("ShipArgs.action == codespar_ship action enum", () => {
    const union: Record<ShipArgs["action"], true> = { label: true, track: true, quote: true };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_ship.input_schema.properties.action!.enum!].sort(),
    );
  });

  it("LedgerArgs.action == codespar_ledger action enum", () => {
    const union: Record<LedgerArgs["action"], true> = {
      entry: true,
      balance: true,
      account: true,
      receipt: true,
      receipts: true,
    };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_ledger.input_schema.properties.action!.enum!].sort(),
    );
  });

  it("CardArgs.action/currency/provider/issuer == codespar_card enums", () => {
    const card = SHARED_META_TOOL_DEFINITIONS.codespar_card;
    const actions: Record<CardArgs["action"], true> = {
      issue: true,
      get: true,
      list: true,
      freeze: true,
      unfreeze: true,
      cancel: true,
    };
    expect(pinned(actions)).toEqual([...card.input_schema.properties.action!.enum!].sort());
    const currencies: Record<CardCurrency, true> = { BRL: true, USD: true };
    expect(pinned(currencies)).toEqual([...card.input_schema.properties.currency!.enum!].sort());
    const issuers: Record<CardIssuer, true> = { pomelo: true, rain: true };
    expect(pinned(issuers)).toEqual([...card.input_schema.properties.provider!.enum!].sort());
    expect(pinned(issuers)).toEqual([...card.input_schema.properties.issuer!.enum!].sort());
    const reasons: Record<CardControlReason, true> = { client_request: true, lost: true, stolen: true, broken: true, upgrade: true };
    expect(pinned(reasons)).toEqual([...card.input_schema.properties.reason!.enum!].sort());
  });

  it("codespar_card publishes the contract §6 surface, pinned (enterprise codespar_card)", () => {
    const card = SHARED_META_TOOL_DEFINITIONS.codespar_card;
    expect(card.name).toBe("codespar_card");
    expect(Object.keys(card.input_schema.properties)).toEqual([
      "action",
      "currency",
      "provider",
      "mandate_id",
      "consumer_id",
      "holder_consumer_id",
      "idempotency_key",
      "holder",
      "card_id",
      "issuer",
      "reason",
    ]);
    expect(card.input_schema.properties.reason!.enum).toEqual(["client_request", "lost", "stolen", "broken", "upgrade"]);
    expect(Object.keys(card.input_schema.properties.holder!.properties!)).toEqual([
      "full_name",
      "email",
      "birthdate",
      "document",
      "address",
      "phone",
    ]);
    // The flat schema cannot say "required when action=issue": currency,
    // mandate_id, consumer_id and idempotency_key are enforced by the server
    // (and by the CLI/SDK callers) on issue, not by the required set.
    expect(card.input_schema.required).toEqual(["action"]);
    // No Pomelo-only vocabulary survives the rename.
    const props = Object.keys(card.input_schema.properties);
    for (const gone of ["cardholder_id", "program_id", "control", "shipping_address", "metadata"]) {
      expect(props).not.toContain(gone);
    }
    expect(card.description).toMatch(/idempotency_key is required on issue/);
    expect(card.description).toMatch(/pending_action/);
    // 8.3: an uncertain issue is never "try again with another key".
    expect(card.description).toMatch(/state=uncertain/);
    expect(card.description).toMatch(/SAME idempotency_key, never by a new key/);
  });

  it("codespar_issue is gone: no alias, no shim (contract §10.1)", () => {
    expect(Object.keys(SHARED_META_TOOL_DEFINITIONS)).not.toContain("codespar_issue");
    for (const def of ALL) expect(def.name).not.toBe("codespar_issue");
  });

  it("ShopArgs.action == codespar_shop action enum", () => {
    const union: Record<ShopArgs["action"], true> = {
      search: true,
      checkout: true,
      checkout_status: true,
    };
    expect(pinned(union)).toEqual(
      [...SHARED_META_TOOL_DEFINITIONS.codespar_shop.input_schema.properties.action!.enum!].sort(),
    );
  });

  it("PayArgs.recipient accepts the bank-account object the definition publishes, field for field", () => {
    const dest: PayBankAccountRecipient = {
      bank: "13935893",
      account: "41055351",
      branch: "0001",
      tax_id: "39588281164",
      name: "Evidencia Homologacao Teste",
      account_type: "CACC",
    };
    // Both payee forms are assignable — a Pix key string and the object.
    const viaKey: PayArgs["recipient"] = "pix@example.com";
    const viaAccount: PayArgs["recipient"] = dest;
    expect(typeof viaKey).toBe("string");
    expect(typeof viaAccount).toBe("object");
    // Every field of the TS object form is declared in the published schema's
    // object branch, so the type a caller compiles against and the schema a
    // validator enforces name the same shape. This asserted the PROSE until
    // core#128 put the shape in the schema; prose was all there was.
    const recipient =
      SHARED_META_TOOL_DEFINITIONS.codespar_pay.input_schema.properties.recipient!;
    const objectBranch = recipient.anyOf?.find((b) => b.type === "object");
    expect(objectBranch, "recipient must publish an object branch").toBeDefined();
    for (const field of Object.keys(dest)) {
      expect(Object.keys(objectBranch!.properties ?? {})).toContain(field);
    }
  });
});

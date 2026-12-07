/* ── Per-call request options ──────────────────────────────────── */

/**
 * Per-call request options. Client-side only — NOT a wire shape; the
 * SDK turns these into an AbortSignal/timeout around the transport.
 * `timeout` overrides the client default; `signal` lets the caller
 * cancel an in-flight call.
 *
 * UNIT: this TypeScript SDK uses **milliseconds** everywhere. The
 * Python client (`codespar`) follows the httpx convention and takes
 * **seconds** (e.g. `timeout=30` is 30s in Python, 30ms in TS). Do not
 * copy a numeric timeout between the two SDKs without converting.
 *
 * SSE IDLE SEMANTICS (intentional cross-SDK divergence): for streams,
 * this TS SDK applies a strict SDK-level idle that resets only on a
 * COMPLETE SSE frame (heartbeat or data) — an incomplete byte trickle
 * that never closes a frame times out. The Python client instead
 * relies on the httpx read timeout, which any incoming byte resets, so
 * a partial-byte trickle keeps a Python stream alive. Both are valid
 * liveness models; the behaviour is deliberately not unified.
 */
export interface CallOptions {
  /** Per-call timeout in MILLISECONDS; overrides the client default. */
  timeout?: number;
  /** Caller AbortSignal. */
  signal?: AbortSignal;
}

/* ── Runtime-agnostic session base ─────────────────────────────── */

export interface SessionBase {
  readonly id: string;
  readonly status: "active" | "closed" | "error";
  execute(
    toolName: string,
    params: Record<string, unknown>,
    opts?: CallOptions,
  ): Promise<ToolResult>;
  send(message: string, opts?: CallOptions): Promise<SendResult>;
  sendStream(message: string, opts?: CallOptions): AsyncIterable<StreamEvent>;
  connections(opts?: CallOptions): Promise<BaseConnection[]>;
  close(opts?: CallOptions): Promise<void>;
}

/* ── Codespar-specific session (extends base) ──────────────────── */

export interface Session extends SessionBase {
  /**
   * Quem a sessao representa, o que ela alcanca, e quando nasceu.
   *
   * Os tres sao escritos sem condicao em `createSession` (session.ts), e
   * estavam fora desta interface. A pagina `api/sdk/client` da doc chegava a
   * DOCUMENTAR a lacuna ("the object the SDK builds also has, untyped on the
   * interface: userId, servers, createdAt"), e o quickstart precisava de um
   * cast para imprimir `session.servers`. Objeto que sempre tem o campo e tipo
   * que nao o declara e uma armadilha silenciosa: o editor nao completa, o
   * `tsc` reprova o uso correto, e quem le a doc acha que inventamos o campo.
   *
   * ⚠️ `tools()` e `findTools()` continuam FORA de proposito. Elas sao internas
   * e as funcoes livres `tools(session)` / `findTools(session)` sao a API
   * publica, conforme o comentario em createSession.
   */
  readonly userId: string;
  readonly servers: string[];
  readonly createdAt: Date;
  proxyExecute(request: ProxyRequest, opts?: CallOptions): Promise<ProxyResult>;
  authorize(
    serverId: string,
    config: AuthConfig,
    opts?: CallOptions,
  ): Promise<AuthResult>;
  /**
   * Search the catalog for a tool that matches a free-form use case.
   * Typed wrapper around `execute("codespar_discover", {...})` — same
   * wire shape, returns `DiscoverResult` instead of generic ToolResult
   * so the agent doesn't have to cast.
   */
  discover(
    useCase: string,
    options?: DiscoverOptions,
    opts?: CallOptions,
  ): Promise<DiscoverResult>;
  /**
   * Surface the connection wizard for a server (or list every server's
   * status). Typed wrapper around
   * `execute("codespar_manage_connections", {...})`. Returns the
   * wizard payload directly — UI components like ConnectionWizardCard
   * render this without further parsing.
   */
  connectionWizard(
    options: ConnectionWizardOptions,
    opts?: CallOptions,
  ): Promise<ConnectionWizardResult>;
  /**
   * Create an INBOUND charge — the buyer pays the merchant. Typed
   * wrapper around `execute("codespar_charge", {...})`. Distinct from
   * the legacy `codespar_pay` rail, which routes to outbound
   * transfers / payouts. Routes to providers that issue charges
   * (Asaas create_payment, MP create_payment, Stripe payment_intent).
   *
   * `amount` is in MAJOR currency units (R$ 125.00 → 125). The
   * provider receives whatever shape it expects (Asaas + MP take
   * decimal major units; Stripe takes minor units — the backend
   * transform converts).
   */
  charge(args: ChargeArgs, opts?: CallOptions): Promise<ChargeResult>;
  /**
   * Async settlement check. After a meta-tool payment call returns,
   * the upstream provider eventually fires a webhook that lands in
   * `events`. This method correlates a tool_call back to the latest
   * known status (pending → succeeded / failed / refunded). Generic
   * across providers — relies on the `idempotency_key` propagated
   * upstream + the `external_reference` field on the normalized event
   * payload. Returns `unknown` when the tool_call has no
   * idempotency_key (legacy / non-meta-tool calls).
   */
  paymentStatus(
    toolCallId: string,
    opts?: CallOptions,
  ): Promise<PaymentStatusResult>;
  /**
   * SSE-streamed sibling of `paymentStatus`. Opens a long-lived
   * connection and invokes `onUpdate` whenever the backend pushes a
   * new envelope (initial snapshot + every state change). Resolves
   * when the backend closes the stream — typically 5s after a
   * terminal state (succeeded / failed / refunded). The optional
   * `signal` cancels the stream from the caller side; the backend
   * sees it as a normal client disconnect and tears its loop down.
   * Falls back to native `fetch` streaming; no extra deps. The
   * polling sibling (`paymentStatus`) stays live for backward compat.
   */
  paymentStatusStream(
    toolCallId: string,
    options: PaymentStatusStreamOptions,
  ): Promise<PaymentStatusResult>;
  /**
   * Async KYC poll. After a `codespar_kyc` call returns, the buyer
   * completes the hosted flow off-platform; provider webhooks (or
   * operator polling) update the verification state asynchronously.
   * This method correlates a tool_call back to the latest known
   * disposition (pending → approved / rejected / review / expired).
   * Generic across providers — same idempotency_key ↔
   * external_reference correlation as `paymentStatus`. Returns
   * `unknown` when the tool_call has no idempotency_key (legacy /
   * non-meta-tool calls).
   */
  verificationStatus(
    toolCallId: string,
    opts?: CallOptions,
  ): Promise<VerificationStatusResult>;
  /**
   * SSE-streamed sibling of `verificationStatus`. Same lifecycle as
   * `paymentStatusStream`: snapshot on open, an update per state
   * change, auto-close 5s after a terminal disposition (approved /
   * rejected / expired). `signal` aborts from the caller side.
   * Polling sibling (`verificationStatus`) stays live.
   */
  verificationStatusStream(
    toolCallId: string,
    options: VerificationStatusStreamOptions,
  ): Promise<VerificationStatusResult>;
  /**
   * Generate a shipping label OR fetch tracking status. Typed wrapper
   * around `execute("codespar_ship", {...})`. Routes to Melhor Envio
   * (BR domestic — Correios + private carriers) by default; international
   * carriers ship under a unified `{origin, destination, items}` envelope
   * as additional rails come online. The agent passes a neutral shape and
   * the router picks the cheapest carrier per request.
   */
  ship(args: ShipArgs, opts?: CallOptions): Promise<ShipResult>;
  /**
   * Record money movement in a double-entry ledger, read account
   * balances, or create accounts. Typed wrapper around
   * `execute("codespar_ledger", {...})`. Routes to the tenant's
   * self-hosted Lerian Midaz instance (multi-currency, multi-asset,
   * immutable + auditable). Distinct from pay/charge (those move real
   * money via PSPs) — this is the system of record / books.
   */
  ledger(args: LedgerArgs, opts?: CallOptions): Promise<LedgerResult>;
  /**
   * Issue, read, list and control payment cards across issuers
   * (codespar_card): BRL on pomelo_brl, USD on rain_usd. Typed wrapper
   * around `execute("codespar_card", {...})`. A refusal with a stable code
   * comes back as a `CardRefusal` value (`state: "refused"`); a non-final
   * issue as `pending_human` (a person must act), `processing` or
   * `uncertain` (both resolved on the SAME idempotency_key, never a new
   * one); transport failures throw.
   * The agent-spend-card primitive; distinct from pay/charge which move
   * money.
   */
  card(args: CardArgs, opts?: CallOptions): Promise<CardResult>;
  /**
   * Buy-side shopping: catalog search → async checkout → Pix mint.
   * Typed wrapper around `execute("codespar_shop", {...})`. The
   * discriminated `ShopArgs`/`ShopResult` give the action-correct
   * result type per action without an untyped cast.
   *
   * Checkout is async: `{action:"checkout"}` returns
   * `{checkout_session_id, status:"in_progress"}`; poll
   * `{action:"checkout_status", checkout_session_id}` until
   * `ready_for_payment` (carries `pix_copia_e_cola`) or `canceled`
   * (carries `error`). Settle the returned Pix via a separate payment
   * tool — settlement and governance are out of this contract.
   *
   * A session declares the `shop` capability to surface this method
   * (the `capabilities: ["shop"]` token); see the contract spec.
   * Requires a runtime that implements the `codespar_shop` meta-tool —
   * a self-hosted OSS runtime with no registered implementation returns
   * "Tool not registered".
   */
  shop(args: ShopArgs, opts?: CallOptions): Promise<ShopResult>;
  /**
   * Shop v0.2 delegated purchases (`/v1/shop/agent/*`). The assistant
   * PROPOSES a purchase and reads where it stands; paying, saving a card and
   * logging in at a store stay the verified person's acts on the dashboard.
   * Each call needs its delegated scope on the key (`shop:purchases:write`,
   * `shop:purchases:read`); a key without it gets 403 `forbidden`. Optional:
   * a runtime without the Shop omits it.
   */
  purchases?: {
    create(input: AgentPurchaseInput, opts?: CallOptions): Promise<AgentPurchaseCreated>;
    get(purchaseId: string, opts?: CallOptions): Promise<AgentPurchase>;
  };
  /**
   * Shop v0.3 research (`/v1/shop/agent/research`): a pedido aberto compared
   * across the consulted stores, with the server's recommendation. Proposes
   * nothing. Needs `shop:purchases:write` to run and `shop:purchases:read` to
   * read back. Optional: a runtime without the Shop omits it.
   */
  research?: {
    create(input: AgentResearchInput, opts?: CallOptions): Promise<AgentResearch>;
    get(researchId: string, opts?: CallOptions): Promise<AgentResearch>;
  };
  /**
   * The AUTHENTICATED person's cards as masked references
   * (`shop:instruments:read`): brand and last four, never a number. Choosing
   * one stays the person's act at Pagar. Since Shop v0.3 the list belongs to
   * the person behind the credential: a project API key or an OAuth token
   * carries no person and is refused 403 `bearer_token_has_no_person`
   * (`BearerTokenHasNoPersonError` in the SDK). A session bound to a person
   * (MCP consent by login) arrives with Shop v0.3 increment 5.
   */
  /**
   * Shop G3.1 data calls (`/v1/shop/agent/data-calls`): draft one from a
   * `data_service` offer of a research, and read it, the four states apart.
   * A key never runs it: `execute` answers `person_required` (403).
   * Optional: a runtime without the Shop omits it.
   */
  dataCalls?: {
    create(input: DataCallCreateInput, opts?: CallOptions): Promise<DataCallCreated>;
    get(proposalId: string, opts?: CallOptions): Promise<DataCallRead>;
    execute(proposalId: string, opts?: CallOptions): Promise<never>;
  };
  instruments?: {
    list(opts?: {
      /** @deprecated Ignored by the API since Shop v0.3: it no longer selects another person's cards. */
      owner?: string;
    } & CallOptions): Promise<AgentInstrument[]>;
  };
  mcp?: { url: string; headers: Record<string, string> };
}

/* ── Shop v0.2 delegated purchases (wire shape, /v1/shop/agent) ──── */

/**
 * A purchase by store and SKUs, or (Shop v0.3) by an offer of this key's
 * research: then the store and the SKU come from the offer and the store
 * quotes it again (`offer_stale` when the price or the shipping moved).
 */
export type AgentPurchaseInput = {
  agentId: string;
  paymentMethod?: "card" | "store_on_file";
  /** The same key with the same intent answers the same purchase. */
  idempotencyKey: string;
} & (
  | { merchant: string; items: { skuId: string; quantity: number }[]; offerId?: never; quantity?: never }
  | { offerId: string; quantity?: number; merchant?: never; items?: never }
);

/* ── Shop v0.3 research (wire shape, /v1/shop/agent/research) ──── */

export interface AgentResearchInput {
  /** The pedido aberto, 2 to 200 characters. */
  query: string;
  /** `product` (default), `service_plan`, `reservation`, or `data_service` (a per-call data service, Shop G3.1). */
  taskKind?: "product" | "service_plan" | "reservation" | "data_service";
  criteria?: {
    priority?: "total" | "eta";
    /** Shipping included, in centavos. */
    maxTotalMinor?: number;
    sources?: ("registry" | "vtex" | "meli" | "web" | "data")[];
    /** Offers per source, 1 to 5. */
    limit?: number;
    /** `taskKind: "data_service"`: the call's params, and the provider's SKU when named. */
    dataService?: { params: Record<string, string>; sku?: string };
  };
}

/* ── Shop G3.1 data calls (`/v1/shop/agent/data-calls`) ── */

/** A data call as the API answers it (`DataCallView`), the four states apart. */
export interface DataCall {
  proposal_id: string;
  run_state: "ready" | "awaiting_user" | "running" | "interrupted" | "completed" | "cancelled";
  awaiting: { reason: string; cause: string | null } | null;
  offer: {
    offer_id: string;
    offer_kind: "data_service";
    merchant_name: string;
    title: string;
    attributes: { coverage: string; refresh: string; license: string; unit: "call"; params: Record<string, string>; offer_version: number; terms_hash: string };
    cost_lines: { kind: "call"; label: string; unit_minor: number; quantity: 1; amount_minor: number }[];
    total_minor: number;
    currency: "BRL";
    observed_at: string;
    valid_until: string;
    source: { kind: "data_catalog" };
  };
  quotation: { state: "valid" | "stale" | "changed"; total_minor: number; previous_total_minor?: number; observed_at: string; valid_until: string };
  authorization: { state: "needed" | "awaiting_approval" | "authorized" | "refused" | "expired"; amount_max_minor: number; approval_id?: string; expires_at?: string };
  commitment: { state: "not_started" | "claimed" | "dispatching" | "settled" | "uncertain" | "failed" | "cancelled"; attempt_id?: string; call_id?: string; at?: string };
  payment: { state: "none" | "held" | "debited" | "released"; held_minor?: number; debited_minor?: number; released_minor?: number; receipt_id?: string };
  confirmation: { state: "none" | "pending" | "confirmed" | "failed"; at?: string; source?: string; result_ref?: string };
  /** Why it ended without a call, or was refused: `commitment_terms_changed`, `data_call_refused`, a mandate's or the Wallet's code, ... */
  error?: { code: string; detail?: string };
  actions: { execute: boolean; cancel: boolean; requote: boolean };
}

/**
 * The protected action while a data call waits for the person (criterion 5): the call's card on the dashboard,
 * behind the person's own sign-in. Only the call's id is in the url. Hand it to the person; then read the call by id.
 */
export interface DataCallNextAction {
  kind: "person_authorization";
  url: string;
  proposal_id: string;
  description: string;
}

/** `GET /v1/shop/agent/data-calls/:id`: the call, and while it waits for the person, the protected action. */
export interface DataCallRead {
  data_call: DataCall;
  next_action: DataCallNextAction | null;
}

/** `POST /v1/shop/agent/data-calls`: the draft, its protected action, and whether the same idempotency key had drafted it already. */
export interface DataCallCreated extends DataCallRead {
  idempotent_replay: boolean;
}

export interface DataCallCreateInput {
  /** The assistant (agent) the draft is made for: its mandate over the provider is the one used. */
  agentId: string;
  /** A `data_service` offer of this key's research (`sof_...`). */
  offerId: string;
  /** 8 to 128 of `[A-Za-z0-9_.:-]`: the same key answers the same draft. */
  idempotencyKey: string;
}

export interface AgentResearchOffer {
  id: string;
  position: number;
  merchant: { id: string; name: string };
  source: { kind: "store_catalog" | "vtex_catalog" | "marketplace_search"; origin: string | null; path: string | null };
  observed_at: string;
  stale: boolean;
  sku: string;
  title: string;
  seller: string | null;
  price_minor: number | null;
  shipping_minor: number | null;
  total_minor: number | null;
  eta_days: number | null;
  availability: "in_stock" | "out_of_stock" | "unknown";
  stock: number | null;
  warranty_text: string | null;
  purchasable: boolean;
  not_purchasable_reason: "merchant_not_in_registry" | "out_of_stock" | "price_unknown" | "shipping_unknown" | null;
}

export interface AgentResearch {
  id: string;
  state: "completed" | "partial";
  query: string;
  criteria: Record<string, unknown>;
  conversation_id: string | null;
  created_at: string;
  expires_at: string;
  sources: { source: string; kind: string; state: "answered" | "failed"; offers: number }[];
  warnings: "research_partial"[];
  offers: AgentResearchOffer[];
  recommendation: {
    id: string;
    outcome: "recommended" | "no_purchasable_offer" | "no_offer_within_budget";
    principal_offer_id: string | null;
    alternative_offer_ids: string[];
    reason_codes: Record<string, string[]>;
    lowest_price: { phrase: "menor preço entre as ofertas consultadas"; offer_id: string; total_minor: number; offers_consulted: number; observed_from: string; observed_to: string } | null;
    decisive_unknowns: { key: "priority"; options: { value: "total" | "eta"; offer_id: string }[] }[];
    scope: { offers_consulted: number; sources: number; window: { from: string; to: string } | null };
  };
}

/** A purchase as an external assistant may read it: references and states only. */
export interface AgentPurchase {
  id: string;
  kind: "purchase";
  state: "drafted" | "awaiting_approval" | "executing" | "succeeded" | "failed" | "denied";
  run_state: "ready" | "awaiting_user" | "running" | "interrupted" | "completed" | "cancelled";
  awaiting: { reason: "instrument" | "store_login" | "cvv" | "approval" | "challenge" } | null;
  merchant: { id: string; name: string };
  items: { sku_id: string; name: string; quantity: number; unit_price_minor: number }[];
  total_minor: number;
  currency: "BRL";
  payment_method: "card" | "store_on_file";
  order: { id: string | null; status: string | null; amount_minor: number | null } | null;
  /** External funding: the Wallet is never debited for a purchase. */
  receipt: { funding_origin: "external_card" | "store_on_file"; wallet_debit: false } | null;
  failure: { code: string } | null;
  next_action: string | null;
}

export interface AgentPurchaseCreated {
  purchase: AgentPurchase;
  proposal: Record<string, unknown> | null;
  idempotent_replay: boolean;
}

export interface AgentInstrument {
  id: string;
  kind: "byo_card";
  brand: string;
  last4: string;
  status: "active";
}

/* ── codespar_charge wire shape ──────────────────────────────── */

/**
 * Inbound charge — the buyer pays the merchant. Mirrors the backend's
 * MetaChargeArgs (codespar-enterprise) so the wire payload matches
 * byte-for-byte. The discriminator vs `codespar_pay` (outbound) is
 * the `buyer` object: a charge always carries customer-facing buyer
 * details because the charge is owned by the merchant and presented
 * to the buyer.
 */
export interface ChargeBuyer {
  name: string;
  email?: string;
  document?: string;
  phone?: string;
}

export interface ChargeArgs {
  /** Amount in MAJOR currency units (R$ 125.00 → 125). */
  amount: number;
  /** ISO-4217 currency code (BRL, USD, EUR). */
  currency: string;
  /** Payment method: pix, boleto, card, wallet (digital-wallet redirect).
   *  Mirrors the codespar_charge definition's `method` enum. */
  method: "pix" | "boleto" | "card" | "wallet";
  /** Charge description shown to the buyer. */
  description: string;
  /** Buyer details (always required — charges are merchant-issued). */
  buyer: ChargeBuyer;
  /** ISO 8601 due date (boleto / Pix expiration). */
  due_date?: string;
}

export interface ChargeResult {
  id: string;
  status: string;
  amount: number;
  currency: string;
  method: string;
  /** Hosted payment URL when the provider issues one (Asaas
   *  invoiceUrl, MP ticket_url, Stripe redirect). */
  charge_url?: string;
  pix_qr_code?: string;
  pix_copy_paste?: string;
  raw?: unknown;
}

/* ── codespar_pay wire shape ─────────────────────────────────── */

/**
 * Outbound payment — the runtime pays a recipient (a transfer/payout).
 * Distinct from `codespar_charge`, which is inbound (a buyer pays the
 * merchant). The discriminator is the payee address (`recipient`,
 * `copia_e_cola`, or `linha_digitavel`) versus charge's `buyer` object.
 *
 * A payee can be addressed three ways:
 *   - `recipient` — a Pix key the rail resolves to a payee, or a
 *     {@link PayBankAccountRecipient} object for a destination with no
 *     registered Pix key (Pix cash-out via initiationType MANUAL).
 *   - `copia_e_cola` — a Pix copia-e-cola / BR Code that already encodes the
 *     payee. When present it identifies the payee server-side and takes
 *     precedence over `recipient`.
 *   - `linha_digitavel` — the digitable line of an EXISTING boleto to settle
 *     (`method: "boleto"`).
 * At least one of the three must be given.
 *
 * `amount` is in MINOR currency units (centavos: R$ 1.25 → 125). This
 * differs from `ChargeArgs.amount`, which is MAJOR units — pay settles a
 * concrete transfer where minor-unit precision matters, charge presents a
 * human-facing price.
 */
export interface PayArgs {
  /** Amount in MINOR currency units (centavos: R$ 1.25 → 125). */
  amount: number;
  /** ISO-4217 currency code (BRL, USD, ...). */
  currency: string;
  /** Payee address — a Pix key (email, phone, CPF/CNPJ, EVP) or a
   *  bank-account object for a destination with no registered Pix key.
   *  Required unless `copia_e_cola` or `linha_digitavel` is given. */
  recipient?: string | PayBankAccountRecipient;
  /** A Pix copia-e-cola / BR Code that encodes the payee. Takes precedence
   *  over `recipient` when present. */
  copia_e_cola?: string;
  /** The 47/48-digit linha digitável (or barcode) of an existing boleto to
   *  settle (`method: "boleto"`). */
  linha_digitavel?: string;
  /** Payment description. */
  description: string;
  /** Payment method. Defaults to "pix" when omitted. The vocabulary is the
   *  codespar_pay definition's `method` enum (ent#932): no sepa/ted, and
   *  for USDC or any on-chain settlement use codespar_crypto_pay. */
  method?: "pix" | "card" | "boleto" | "wire";
  /** Pre-authorized mandate id the spend runs under. */
  mandateId?: string;
  /** The caller's idempotency key, reused verbatim on every retry of the
   *  SAME payment: a repeat returns the first result instead of paying
   *  twice, and a new key is a new payment. REQUIRED when
   *  `method: "boleto"` (the runtime refuses a boleto pay without it);
   *  recommended for every money-moving call. */
  idempotency_key?: string;
  /** Optional: the obligation this payment settles (an invoice, or one
   *  installment), 1-128 characters with no control characters. Unique per
   *  organization, project and the agent of the signed mandate: the same
   *  reference again answers the ORIGINAL payment and sends nothing; with a
   *  different amount or payee it is refused (`obligation_reference_conflict`).
   *  The same obligation always keeps the same reference: an uncertain
   *  original (`psp_attempt_uncertain`) is reconciled, never resent under
   *  another reference.
   *  Accepted on Pix and boleto payments a consumer mandate governs; refused
   *  (`obligation_reference_unsupported`) on a direct Pix no mandate governs. */
  obligation_reference?: string;
  /** Free-form metadata forwarded to the rail. */
  metadata?: Record<string, unknown>;
}

/**
 * Bank-account destination for a Pix cash-out to a payee with no registered
 * Pix key (initiationType MANUAL) — the object form of
 * {@link PayArgs.recipient}. Mirrors the shape the runtime's `codespar_pay`
 * accepts: `{bank, account, branch, tax_id, name, account_type?}`.
 */
export interface PayBankAccountRecipient {
  /** Destination bank id (ISPB code). */
  bank: string;
  /** Account number, with check digit. */
  account: string;
  /** Branch (agência) number. */
  branch: string;
  /** Recipient CPF/CNPJ. */
  tax_id: string;
  /** Recipient full/legal name. */
  name: string;
  /** Account type code (e.g. CACC); the rail's default applies when
   *  omitted. */
  account_type?: string;
}

export interface PayResult {
  id: string;
  status: string;
  /** True once the rail confirms settlement; false for an accepted-but-
   *  still-settling async payment (e.g. a Pix cash-out reported as
   *  processing). */
  settled?: boolean;
  /** Human-friendly status line for the agent to relay, so a raw
   *  "processing" isn't surfaced as "did it work?". */
  status_message?: string;
  /** Echoed amount in MINOR currency units. */
  amount: number;
  currency: string;
  method: string;
  /** Echoed payee — the resolved recipient. */
  recipient: string;
  pix_qr_code?: string;
  pix_copy_paste?: string;
  /** When this payment settled a checkout session, the id of that checkout —
   *  the join key that ties an issued checkout to the payment that settled it.
   *  Additive and optional: a direct payment with no originating checkout
   *  leaves it unset, and consumers that ignore it are unaffected. The merchant
   *  copy-paste the checkout carried is deliberately NOT echoed here — it is a
   *  payable instrument and is kept out of results and logs. */
  checkout_session_id?: string;
  raw?: unknown;
}

/* ── codespar_kyc wire shape ─────────────────────────────────── */

/**
 * KYC / risk-scoring args. The `buyer` envelope carries everything the
 * verification rail needs to identify the subject (name, email, national
 * document, country); the rail plucks the fields it needs.
 *
 * `check_type` selects the verification rail:
 *   - identity             Full KYC (document + selfie + database)
 *   - document             Document-only verification
 *   - risk-score           Behavioral risk score (returns a numeric `score`)
 *   - sanctions            OFAC / PEP screening
 *   - onboarding           Open a BR payment account (natural person, CPF):
 *                          verifies AND provisions the consumer's funding
 *                          source (codespar_wallet / codespar_pay)
 *   - onboarding-business  Open a BR payment account (legal person, CNPJ —
 *                          PJ/MEI); documentoscopia targets buyer.owner[0]
 *   - status               Poll a prior verification by `verification_id`
 *
 * KYC is async: a returned result records that the verification was created
 * with the rail. The subject completes the hosted flow off-platform; poll
 * the disposition with the `verificationStatus` correlation method, or with
 * `check_type: "status"` (pass `verification_id` + `document_number`).
 */
export interface KycArgs {
  /** Subject details the rail identifies the person from. */
  buyer: Record<string, unknown>;
  /** The verification rail — the codespar_kyc definition's `check_type`
   *  enum. */
  check_type:
    | "identity"
    | "document"
    | "risk-score"
    | "sanctions"
    | "onboarding"
    | "onboarding-business"
    | "status";
  /** From a prior call — REQUIRED with `check_type: "status"`. It names the
   *  proposal that verified the document and is the only thing that
   *  provisions a payment account. */
  verification_id?: string;
  /** CPF (or CNPJ for an onboarding-business proposal) — required with
   *  `check_type: "status"`; must match the document the
   *  `verification_id`'s proposal verified. */
  document_number?: string;
  /** Whose account/verification — defaults to the session user id
   *  (onboarding + status). */
  consumer_id?: string;
  /** Free-form metadata forwarded to the rail. */
  metadata?: Record<string, unknown>;
}

export interface KycResult {
  /** Rail-side verification id the agent polls for completion. */
  verification_id: string;
  status: string;
  check_type: string;
  /** Hosted verification URL when the rail issues one. Null for
   *  server-side scoring rails that have no hosted flow. */
  hosted_url?: string | null;
  /** Numeric risk score in [0, 1] for risk-score checks; higher = more
   *  fraud-like. Absent for identity / document checks. */
  score?: number;
  raw?: unknown;
}

/* ── codespar_ship wire shape ────────────────────────────────── */

/**
 * Shipping args. Three actions over a unified address+items envelope:
 *   - label  Generate a shipping label (issues a tracking code)
 *   - quote  Calculate carrier rates for a route + items
 *   - track  Fetch current tracking status for a shipment
 *
 * Mirrors the backend's MetaShipArgs (codespar-enterprise) so the wire
 * payload matches byte-for-byte. Operator overrides (Melhor Envio
 * service ids, NFe access keys for declared-value shipments) flow
 * through `metadata`.
 */
export interface ShipAddress {
  postal_code: string;
  city?: string;
  state?: string;
  country?: string;
  line_1?: string;
  number?: string;
}

export interface ShipItem {
  description?: string;
  weight_g: number;
  width_cm?: number;
  height_cm?: number;
  length_cm?: number;
  quantity?: number;
  declared_value?: number;
}

export interface ShipArgs {
  /** label | track | quote. */
  action: "label" | "track" | "quote";
  /** Sender address (required for action=label|quote). */
  origin?: ShipAddress;
  /** Recipient address (required for action=label|quote). */
  destination?: ShipAddress;
  /** Items to ship — each with weight_g + dimensions. Required for
   *  action=label|quote. */
  items?: ShipItem[];
  /** fastest | cheapest | standard. Default: cheapest. */
  service_level?: "fastest" | "cheapest" | "standard";
  /** Required for action=track. */
  tracking_code?: string;
  /** Provider-specific overrides (Melhor Envio service_id, NFe key for
   *  declared-value shipments, etc). */
  metadata?: Record<string, unknown>;
}

export interface ShipResult {
  id: string;
  status: string;
  tracking_code?: string;
  label_url?: string;
  carrier?: string;
  estimated_delivery?: string;
  cost_minor?: number;
  raw?: unknown;
}

/* ── codespar_ledger wire shape ──────────────────────────────── */

/**
 * Ledger args. Three actions over a tenant's self-hosted double-entry
 * ledger (Lerian Midaz). Mirrors the backend's MetaLedgerArgs
 * (codespar-enterprise) so the wire payload matches byte-for-byte.
 *   - entry    Post an n:n journal transaction (source debits must
 *              equal destination credits, same asset)
 *   - balance  Read an account's balances
 *   - account  Create an account for an asset
 * The connection (base_url + org_id + ledger_id) is operator-seeded,
 * never passed by the agent. Amounts are in MINOR units (cents).
 */
export interface LedgerLeg {
  /** Account alias, e.g. "@wallet/user_123". */
  account: string;
  /** Amount in minor units (cents). */
  amount: number;
}

export interface LedgerArgs {
  /** entry | balance | account | receipt | receipts. */
  action: "entry" | "balance" | "account" | "receipt" | "receipts";
  /** Asset / currency code for entry + account (BRL, USD, USDC, ...). */
  asset?: string;
  /** Decimal places for the asset. Default 2 (fiat); JPY=0, most
   *  crypto=6/8. */
  scale?: number;
  /** Debit side(s) of an entry. Required for action=entry. */
  source?: LedgerLeg[];
  /** Credit side(s) of an entry. Required for action=entry. */
  destination?: LedgerLeg[];
  /** Transaction description (entry only). */
  description?: string;
  /** Account UUID to read balances for. Required for action=balance. */
  account?: string;
  /** Account alias for action=account, e.g. "@wallet/user_123". */
  alias?: string;
  /** Account display name (action=account). */
  name?: string;
  /** Midaz account type (deposit, savings, external). Default deposit.
   *  action=account only. */
  type?: string;
  /** The agentic receipt id (rcpt_...) to read. Required for action=receipt. */
  receipt_id?: string;
  /** Whose receipts to list. Defaults to the session user. action=receipts. */
  consumer_id?: string;
  /** Max receipts to list (action=receipts, default 50). */
  limit?: number;
  /** Free-form metadata stored on the entry / account. */
  metadata?: Record<string, unknown>;
}

export interface LedgerResult {
  /** Transaction or account id (entry / account actions). */
  id?: string | null;
  status?: string;
  /** Account id echoed back on creation. */
  account_id?: string | null;
  alias?: string | null;
  /** Per-asset available + on-hold amounts (action=balance). */
  balances?: unknown;
  raw?: unknown;
}

/* ── Agentic receipt (the Control Record) ────────────────────── */

/** One settle-time policy divergence recorded on a receipt (OBSERVE mode) —
 *  e.g. the settled amount/payee diverging from the bound quote. */
export interface ReceiptException {
  code: string;
  detail: string;
  at: string;
}

/**
 * The canonical agentic receipt — the Control Record of one agentic spend.
 * Binds four linked records into a tamper-evident chain so the spend proves
 * not just that money moved, but that the agent APPROVED X, PAID X, and the
 * order/resource was DELIVERED. Returned by codespar_ledger action=receipt.
 * The receipt STRUCTURE is rail-agnostic; only the delivery proof artifact
 * differs (NF-e + Pix endToEndId for the fiscal path, the x402 resource
 * response + on-chain finality for crypto). `chain` is SHA-256 over the RFC
 * 8785 canonical JSON of the records present; `receipt_sig` is the consumer
 * HMAC over `chain` (the same trust root that signed the mandate).
 */
export interface AgenticReceipt {
  receipt_id: string;
  /** paid: payment sealed, no delivery yet. exception: a settle-time quote
   *  divergence was observed (still settled). delivered: a delivery record was
   *  folded in. voided: reversed. */
  state: "paid" | "exception" | "delivered" | "voided";
  mandate: {
    id: string;
    nonce: string;
    /** The mandate purpose the spend was bound to. */
    scope: string;
    currency: string;
    /** The consumer HMAC that signed the mandate. */
    sig: string;
  };
  /** The offer the agent approved (seller / resource / price), bound + signed
   *  into the receipt. Null when no quote was provided. */
  quote: {
    seller: string | null;
    resource: string | null;
    price_minor: number | null;
    payee: string | null;
    session_id: string | null;
    sig: string | null;
    at: string | null;
  } | null;
  payment: {
    /** pix | card | usdc-onchain | ... */
    rail: string;
    provider: string | null;
    /** PSP tx id / Pix endToEndId / on-chain hash. */
    tx_id: string | null;
    amount_minor: number;
    attempt_id: string;
    /** True when real money moved (e.g. a Celcoin cash-out); false for a
     *  pending charge (e.g. a Mercado Pago QR). */
    money_moved: boolean;
    at: string | null;
  };
  /** Proof of what was received. Rail-specific: an order confirmation / NF-e
   *  for the fiscal (Pix) path, the x402 resource response for crypto. Null
   *  until a delivery record is folded in. */
  delivery: {
    /** confirmed | pending | failed. */
    result: string | null;
    proof: string | null;
    /** order_confirmation | nfe | nfse | tracking | resource. */
    kind: string | null;
    nfe_chave: string | null;
    at: string | null;
  } | null;
  /** SHA-256 over the canonical JSON of the records present:
   *  hash(mandate -> quote -> payment -> delivery). */
  chain: string;
  /** Consumer HMAC over `chain`. */
  receipt_sig: string;
  exceptions: ReceiptException[];
}

/** Result of codespar_ledger action=receipt (read one by receipt_id). A
 *  missing receipt returns found:false (not an error). */
export interface LedgerReceiptResult {
  found: boolean;
  receipt?: AgenticReceipt;
  /** Echoed back when found is false. */
  receipt_id?: string;
}

/** Result of codespar_ledger action=receipts (list a consumer's receipts). */
export interface LedgerReceiptsResult {
  receipts: AgenticReceipt[];
  count: number;
}

/* ── codespar_card wire shape ────────────────────────────────── */

/**
 * One Cards contract across issuers (enterprise CONTRATO-codespar-card §1-§6):
 * BRL cards on `pomelo_brl` (Pomelo), USD cards on `rain_usd` (Rain). The
 * server resolves the program, the market and every requirement; nothing in
 * the request decides the issuer of an existing card (it is read from the
 * record behind `card_id`).
 */
export type CardIssuer = "pomelo" | "rain";
/** The CARD currency. How a card is funded is separate data: `CardView.funding`. */
export type CardCurrency = "BRL" | "USD";
/** Program registry, code-side on the server. */
export type CardProgram = "pomelo_brl" | "rain_usd";
export type CardAction = "issue" | "get" | "list" | "freeze" | "unfreeze" | "cancel";
export type CardControlAction = "freeze" | "unfreeze" | "cancel";
/** Normalized card state; the issuer's raw value stays in `issuer_status`. */
export type CardStatus = "pending" | "not_activated" | "active" | "blocked" | "canceled";

/**
 * action=issue. `idempotency_key` is required: a retry with the same key
 * resumes the same request (same program, same backend operation) and never
 * issues a second card. `provider` is optional; omitted, the currency picks
 * the program (BRL -> pomelo_brl, USD -> rain_usd).
 */
export interface CardIssueArgs {
  action: "issue";
  currency: CardCurrency;
  provider?: CardIssuer;
  mandate_id: string;
  consumer_id: string;
  /** A company's pomelo_brl card only, and required there: the person who will hold the card, as their own consumer. */
  holder_consumer_id?: string;
  idempotency_key: string;
  /** Pomelo cardholder identity (pomelo_brl). Without it the issue answers pending_human/complete_holder_profile. Rain refuses it. */
  holder?: CardHolder;
}

/** The Pomelo cardholder identity sent on a pomelo_brl issue. */
export interface CardHolder {
  full_name: string;
  email: string;
  /** YYYY-MM-DD. */
  birthdate: string;
  document: { type: string; value: string; issuing_country: string };
  address: {
    line1: string;
    line2?: string;
    street_number?: string;
    neighborhood?: string;
    city: string;
    state?: string;
    postal_code: string;
    municipality?: string;
    country: string;
  };
  phone?: string;
}

/** Why a control was asked for. */
export type CardControlReason = "client_request" | "lost" | "stolen" | "broken" | "upgrade";

/** action=get: one card by id (`icrd_...` Pomelo, `rcrd_...` Rain). */
export interface CardGetArgs {
  action: "get";
  card_id: string;
}

/** action=list: cards of both issuers, optionally filtered. */
export interface CardListArgs {
  action: "list";
  issuer?: CardIssuer;
  mandate_id?: string;
  consumer_id?: string;
}

/**
 * action=freeze | unfreeze | cancel, routed by the card's recorded issuer.
 * Both programs support all three (cancel is permanent); an action the
 * card's state does not allow is refused with `card_action_unsupported`
 * (see `available_actions`). An issuer answer that may or may not have
 * applied the change is `card_control_uncertain`: read the card again.
 */
export interface CardControlArgs {
  action: CardControlAction;
  card_id: string;
  reason?: CardControlReason;
}

export type CardArgs = CardIssueArgs | CardGetArgs | CardListArgs | CardControlArgs;

/** How the program was chosen at issue. */
export interface CardSelection {
  provider_requested: CardIssuer | null;
  chosen_by: "provider" | "currency";
}

/**
 * What a card spends (rain_usd today): the account's CodeSpar BRL wallet,
 * priced in BRL at authorization. Never the program's settlement asset.
 * Pinned to the served schema by `card-wire.test.ts` in `@codespar/sdk`.
 */
export interface CardFunding {
  source: "wallet";
  currency: "BRL";
}

/**
 * How CodeSpar settles a program with its issuer, from its own treasury
 * (`GET /v1/cards/programs`). A program fact, never what a card or its
 * holder spends.
 */
export interface CardProgramSettlement {
  asset: "USDC";
  by: "codespar";
}

/** Pomelo cards: whether the card can be spent through CodeSpar's CDE. `pending` resolves on the same Idempotency-Key, never a new card. */
export type CardPaymentToken = "ready" | "pending" | "not_configured";

/** The card view (REST and codespar_card): get, controls, list items, an issued card. */
export interface CardView {
  /** Discriminant slot: a card view carries no `state` (see CardIssued). */
  state?: never;
  id: string;
  issuer: CardIssuer;
  program: CardProgram;
  currency: CardCurrency;
  status: CardStatus;
  issuer_status: string | null;
  last4: string | null;
  network: "visa" | "mastercard" | null;
  mandate_id: string | null;
  consumer_id: string | null;
  created_at: string;
  /** Only what the program supports AND the card state allows (both programs: freeze, unfreeze, cancel; cancel is permanent). */
  available_actions: CardControlAction[];
  /** Rain cards: what the card spends. */
  funding?: CardFunding;
  /** Pomelo cards: CDE tokenization state. Never a token value. */
  payment_token?: CardPaymentToken;
}

/** action=issue, card issued (first call or an idempotent replay). The card view is nested in `card`. */
export interface CardIssued {
  state: "issued";
  issue_request_id: string;
  issuer: CardIssuer;
  program: CardProgram;
  selection: CardSelection;
  card: CardView;
  /** The automated-issuance authorization the issue ran under (contract §8.1). */
  authorization_id: string | null;
  authorization_active: boolean;
}

export type CardPendingActionKind =
  | "issuer_kyc"
  | "accept_terms"
  | "authorize_automated_issuance"
  | "bind_key_to_mandate"
  | "complete_holder_profile";

/**
 * Who must act. `holder` and `company_signatory` are different people with
 * different records (contract §8.2): an org admin never accepts a holder's
 * personal terms, and a PJ card for a company user still needs that user's
 * own acceptance.
 */
export type CardPendingActor = "holder" | "company_signatory" | "org_admin";

/**
 * A requirement only a person can satisfy. Hand `url` to `actor`; never
 * accept anything on their behalf. `id` is stable for the same request and
 * kind. Once done, retry with the SAME idempotency_key.
 */
export interface CardPendingAction {
  id: string;
  kind: CardPendingActionKind;
  actor: CardPendingActor;
  url: string | null;
}

/** Fields every non-final issue answer carries. */
interface CardIssueRequestRef {
  issue_request_id: string;
  issuer: CardIssuer;
  program: CardProgram;
  selection?: CardSelection;
}

/** action=issue, waiting on a person (REST answers 202). */
export interface CardPendingHuman extends CardIssueRequestRef {
  state: "pending_human";
  pending_action: CardPendingAction;
}

/** action=issue, the issuer was called and has not answered yet. Read it again with the SAME key. */
export interface CardProcessing extends CardIssueRequestRef {
  state: "processing";
  /** When to read it again, with the SAME key. */
  retry_after_seconds?: number;
}

/**
 * action=issue, the issuer timed out or answered ambiguously: the card MAY
 * exist there. It is resolved by reconciliation on the SAME request (same
 * idempotency_key, same backend reference), never by a new key: a new key
 * would be a second issuance.
 */
export interface CardUncertain extends CardIssueRequestRef {
  state: "uncertain";
  retry_after_seconds?: number;
  note?: string;
  /** The issuer's raw code, when it sent one. */
  issuer_code?: string;
}

/** action=list. */
export interface CardList {
  state?: never;
  cards: CardView[];
}

export type CardUnavailableReason =
  | "not_configured"
  | "not_verified"
  | "verify_failed"
  | "live_blocked"
  | "account_not_eligible"
  | "issuer_disabled"
  | "issuer_not_supported"
  | "pomelo_pj_authority_source";

export type CardRefusalCode =
  | "card_issuer_unavailable"
  | "card_program_not_found"
  | "card_action_unsupported"
  | "card_terms_policy_missing"
  | "card_oauth_not_bound"
  | "card_holder_not_eligible"
  | "card_issue_refused"
  | "card_issue_request_failed"
  | "card_control_failed"
  | "card_control_uncertain"
  | "idempotency_key_conflict"
  | (string & {});

/** One program as the server sees it for the caller's project and environment. */
export interface CardProgramAvailability {
  program: CardProgram;
  issuer: CardIssuer;
  currency: CardCurrency;
  available?: boolean;
  reason?: CardUnavailableReason;
  operations?: CardAction[];
  /** rain_usd: what its cards spend. */
  funding?: CardFunding;
  /** rain_usd: how CodeSpar settles the program with the issuer. */
  settlement?: CardProgramSettlement;
}

/**
 * A refusal with a stable code, returned (not thrown) by `session.card()`.
 * `state` and `http_status` are stamped by the client; the fields after
 * `http_status` come from the refusal body when the server sends them.
 */
export interface CardRefusal {
  state: "refused";
  code: CardRefusalCode;
  message: string | null;
  /** HTTP status of the refusal: the body's own `http_status` when it carries one, else the response status. */
  http_status: number;
  reason?: CardUnavailableReason | (string & {});
  available_programs?: CardProgramAvailability[];
  issuer?: CardIssuer;
  program?: CardProgram;
  action?: CardAction;
  available_actions?: CardControlAction[];
  /** On `card_issue_request_failed`: the request that failed, and why (issuer_refused | issuer_revoked | reconciled_absent | a Pomelo code). */
  issue_request_id?: string;
  failure_code?: string;
  /** The refusal body as received. */
  raw: unknown;
}

/**
 * A definitive failure is never an issue `state`: it is a refusal
 * (`card_issue_refused`, a Pomelo code, or `card_issue_request_failed` on a
 * later call with the same key, with `failure_code`).
 */
export type CardIssueResult = CardIssued | CardPendingHuman | CardProcessing | CardUncertain | CardRefusal;

/**
 * Narrow on `state`: "issued" | "pending_human" | "processing" |
 * "uncertain" | "refused"; no `state` is a card view (get,
 * freeze, unfreeze, cancel) or a list (`"cards" in result`).
 */
export type CardResult = CardIssueResult | CardView | CardList;

/* ── GET /v1/cards/readiness ─────────────────────────────────── */

/**
 * The pending-action kinds plus the admin/environment checks.
 * `company_account_bound` (rain_usd, company holder only): done when the
 * project's own account is bound, open and held by the company; otherwise
 * `blocked` (actor `company_signatory`) with the missing link as `reason`,
 * and issue is refused 409 `card_company_account_not_bound`.
 */
export type CardRequirementKind =
  | CardPendingActionKind
  | "integration_connected"
  | "environment"
  | "issuer_capability_pending"
  | "verify_company_representative"
  | "company_account_bound";

export type CardRequirementStatus = "done" | "pending" | "blocked" | "not_applicable";

/** One step of a program's checklist. The same server function computes it and the issue requirements. */
export interface CardRequirement {
  kind: CardRequirementKind;
  status: CardRequirementStatus;
  actor: CardPendingActor;
  action_url?: string;
  reason?: string;
  pending_action_id?: string;
  /** complete_holder_profile: exactly the fields still missing. */
  missing_fields?: string[];
  mandate_id?: string;
  bound_api_key_ids?: string[];
}

export interface CardProgramReadiness {
  program: CardProgram;
  issuer: CardIssuer;
  currency: CardCurrency;
  ready: boolean;
  requirements: CardRequirement[];
}

/** `GET /v1/cards/readiness` (read-only; person session or API key). */
export interface CardReadiness {
  /** `automated`: an API key / OAuth issue. `person`: the competent person in the dashboard. */
  mode: "automated" | "person";
  programs: CardProgramReadiness[];
}

/* ── codespar_shop wire shape ────────────────────────────────── */

/**
 * Buy-side shopping primitive: catalog search → checkout → Pix mint.
 * Three actions over the canonical async/flattened wire shape:
 *   - search           Find offers for a query at a merchant
 *   - checkout         Start an async checkout (returns a session id)
 *   - checkout_status  Poll a checkout session to terminal state
 *
 * The contract is the source of truth for the wire payload; the
 * full consumer-facing specification (schemas, error table, state
 * machine, versioning stance) lives in docs/codespar-shop-contract.md.
 *
 * The contract stops at minting a payable `pix_copia_e_cola`; it does
 * NOT settle money and performs no KYC / mandate / cap check. Those are
 * separate tools with separate governance — a returned Pix is a payment
 * request, not an approved purchase.
 *
 * The typed `session.shop()` facade requires a runtime that implements
 * the `codespar_shop` meta-tool. A self-hosted OSS runtime with no
 * registered implementation returns "Tool not registered".
 */

/** One buyable SKU under a `ShopOffer`. */
export interface ShopVariant {
  /**
   * The ready-to-buy SKU id. Note the field-name asymmetry the contract
   * documents (not a bug): pass this `sku_id` as the checkout item's
   * `variant_id`. The product id is NOT buyable — only the SKU is.
   */
  sku_id: string;
  title?: string;
  /** Integer minor units (centavos). */
  price_minor?: number;
  /** ISO-4217 currency code (default "BRL"). */
  currency?: string;
  available: boolean;
}

/** A flattened catalog offer returned by `search`. */
export interface ShopOffer {
  product_id: string;
  /** Offer-level SKU when the offer has a single buyable SKU. */
  sku_id?: string;
  title?: string;
  /** Integer minor units (centavos). */
  price_minor?: number;
  /** ISO-4217 currency code (default "BRL"). */
  currency?: string;
  image?: string;
  url?: string;
  available: boolean;
  variants: ShopVariant[];
}

/** A line item for a VTEX-rail `checkout`. */
export interface ShopCheckoutItem {
  /** The buyable SKU — pass `ShopVariant.sku_id` here. */
  variant_id: string;
  /** Defaults to 1 when omitted. */
  quantity?: number;
  /** VTEX marketplace sub-seller id for a third-party SKU. */
  seller?: string;
}

/** Optional vaulted buyer profile merged with the saved profile. */
export interface ShopBuyer {
  name?: string;
  email?: string;
  cpf?: string;
  phone?: string;
}

/** Optional vaulted delivery address; `cep` required when present. */
export interface ShopAddress {
  cep: string;
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

/** Search the catalog for offers. */
export interface ShopSearchArgs {
  action: "search";
  /** Free-form query (required). */
  query: string;
  /** Result cap, enforce-clamped to 1..20 (default 10). */
  limit?: number;
  /** Open merchant string resolved to a rail at runtime. */
  merchant?: string;
}

/**
 * Start a checkout. The "items XOR url, gated by rail" rule: pass
 * `items` for the VTEX rail, or `url` for the Mercado Livre PDP rail —
 * not both. Returns immediately with a session id; poll
 * `checkout_status` for the terminal Pix.
 */
export interface ShopCheckoutArgs {
  action: "checkout";
  merchant?: string;
  /** VTEX rail: line items by SKU. */
  items?: ShopCheckoutItem[];
  /** Mercado Livre rail: the product-detail-page URL. */
  url?: string;
  /** Buyer scope; defaults to the calling agent's id when omitted. */
  consumer_id?: string;
  buyer?: ShopBuyer;
  address?: ShopAddress;
}

/** Poll a checkout session for its terminal state. */
export interface ShopStatusArgs {
  action: "checkout_status";
  checkout_session_id: string;
}

/**
 * Discriminated on `action`, so a caller gets the action-correct
 * result type without an untyped cast (the closed action set is
 * `search | checkout | checkout_status`; default `search`).
 */
export type ShopArgs = ShopSearchArgs | ShopCheckoutArgs | ShopStatusArgs;

/** Terminal/non-terminal checkout-status values. */
export type ShopCheckoutStatus =
  | "in_progress"
  | "ready_for_payment"
  | "canceled";

/** Result of `search`. Zero results is `products: []`, not an error. */
export interface ShopSearchResult {
  rail: string;
  products: ShopOffer[];
}

/** Result of `checkout` — always async, status is `in_progress`. */
export interface ShopCheckoutResult {
  checkout_session_id: string;
  status: "in_progress";
  /** Advisory free-text status message. */
  message?: string;
}

/**
 * Result of `checkout_status`. `pix_copia_e_cola` + `total_minor` are
 * present only at `ready_for_payment`; `error` only at `canceled`.
 */
export interface ShopStatusResult {
  checkout_session_id: string;
  status: ShopCheckoutStatus;
  rail?: string;
  /** Integer minor units (centavos). */
  total_minor?: number;
  /** The payable Pix copia-e-cola — present only at ready_for_payment. */
  pix_copia_e_cola?: string;
  order_status?: string;
  /** Failure detail — present only at canceled. */
  error?: string;
}

/**
 * Discriminated result union mirroring `ShopArgs`. A `ready_for_payment`
 * status result exposes typed `pix_copia_e_cola` + `total_minor`; a
 * `canceled` result exposes typed `error` — no `unknown` cast.
 */
export type ShopResult =
  | ShopSearchResult
  | ShopCheckoutResult
  | ShopStatusResult;

/* ── /v1/tool-calls/:id/payment-status wire shape ──────────────── */

export type PaymentStatus =
  | "pending"
  | "succeeded"
  | "failed"
  | "refunded"
  | "updated"
  | "unknown";

export interface PaymentStatusEvent {
  event_type: string;
  received_at: string;
  provider: string | null;
  provider_action: string | null;
  payment_id: string | null;
}

export interface PaymentStatusResult {
  tool_call_id: string;
  payment_status: PaymentStatus;
  /** Null for legacy / non-meta-tool calls that didn't propagate a
   *  key upstream. */
  idempotency_key: string | null;
  /** The execute-time status (success/error). The asynchronous
   *  payment_status above is independent — a successful execute can
   *  still be pending settlement, and a settled payment can be later
   *  refunded. */
  original_status: string;
  events: PaymentStatusEvent[];
}

/** Options for `Session.paymentStatusStream`. The callback receives
 *  the SAME envelope shape as `paymentStatus()` returns — call sites
 *  can render incremental UI off the same parser they already wrote.
 *  The promise resolves with the LAST envelope seen, so callers that
 *  only care about the terminal disposition can `await` it without
 *  wiring `onUpdate`. */
export interface PaymentStatusStreamOptions {
  onUpdate?: (envelope: PaymentStatusResult) => void;
  signal?: AbortSignal;
  /** Per-call idle timeout in ms; overrides the client default. */
  timeout?: number;
}

/* ── /v1/tool-calls/:id/verification-status wire shape ─────────── */

/**
 * KYC polling analog of PaymentStatus. After `codespar_kyc` returns,
 * the buyer completes the hosted flow asynchronously (Persona inquiry,
 * Sift scoring, Konduto / Truora review). Webhooks normalize into
 * `commerce.kyc.*` events; this status is the latest known
 * disposition.
 *
 * Priority: approved > rejected > review > expired > pending > unknown.
 */
export type VerificationStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "review"
  | "unknown";

export interface VerificationStatusEvent {
  event_type: string;
  received_at: string;
  provider: string | null;
  verification_id: string | null;
}

export interface VerificationStatusResult {
  tool_call_id: string;
  verification_status: VerificationStatus;
  /** Null for legacy / non-meta-tool calls that didn't propagate a
   *  key upstream. */
  idempotency_key: string | null;
  /** The execute-time status (success/error). The asynchronous
   *  verification_status above is independent — a successful execute
   *  only means the verification was created with the provider; the
   *  buyer still has to complete the hosted flow. */
  original_status: string;
  /** Buyer-facing verification URL (Persona inquiry, Truora link).
   *  Null for server-side scoring rails (Sift, Konduto risk-score)
   *  that have no hosted flow, or when the originating tool_call's
   *  output didn't surface the field. Best-effort — pulled from the
   *  call's stored output JSON. */
  hosted_url: string | null;
  events: VerificationStatusEvent[];
}

/** Options for `Session.verificationStatusStream`. Same shape as
 *  `PaymentStatusStreamOptions` — `onUpdate` receives the typed
 *  envelope on every state change; `signal` cancels the stream;
 *  the promise resolves with the last envelope observed. */
export interface VerificationStatusStreamOptions {
  onUpdate?: (envelope: VerificationStatusResult) => void;
  signal?: AbortSignal;
  /** Per-call idle timeout in ms; overrides the client default. */
  timeout?: number;
}

/* ── codespar_discover wire shape ───────────────────────────────── */

export interface DiscoverOptions {
  category?: string;
  country?: string;
  /** Max related results returned. Clamped 1..20 server-side. */
  limit?: number;
}

export interface DiscoverToolMatch {
  server_id: string;
  tool_name: string;
  description: string;
  http_method: string;
  endpoint_template: string;
  cosine_distance: number | null;
  trigram_similarity: number | null;
  connection_status: "connected" | "disconnected" | "not_required";
  known_pitfalls: string[];
  recommended_plan: DiscoverPlanStep[];
}

export interface DiscoverPlanStep {
  step: string;
  description?: string;
  prereq?: boolean;
  action?: boolean;
}

export interface DiscoverResult {
  use_case: string;
  /** Which path served the result. embedding > trigram in quality. */
  search_strategy: "embedding" | "trigram" | "empty";
  recommended: DiscoverToolMatch | null;
  related: DiscoverToolMatch[];
  next_steps: string[];
}

/* ── codespar_manage_connections wire shape ─────────────────────── */

export interface ConnectionWizardOptions {
  /** Defaults to "status" when server_id is given, else "list". */
  action?: "list" | "status" | "initiate";
  server_id?: string;
  country?: string;
  environment?: "live" | "test";
  /** Path inside the dashboard to redirect to after the user finishes
   *  connecting (initiate only). Validated to /dashboard/* on the
   *  dashboard side. */
  return_to?: string;
}

export interface ConnectionStatusRow {
  server_id: string;
  display_name: string;
  auth_type: string;
  status: "connected" | "disconnected" | "not_required" | "expired";
  difficulty: "easy" | "medium" | "hard";
  connection_metadata: Record<string, unknown>;
  connected_at: string | null;
}

export interface ConnectionWizardInstructions {
  server_id: string;
  display_name: string;
  auth_type: string;
  difficulty: "easy" | "medium" | "hard";
  status: ConnectionStatusRow["status"];
  connect_url: string;
  instructions: string[];
  required_secrets: Array<{ name: string; hint?: string }>;
  known_pitfalls: string[];
  next_action: string;
}

export interface ConnectionWizardResult {
  action: "list" | "status" | "initiate";
  /** Populated for action=list. */
  connections: ConnectionStatusRow[];
  /** Populated for action=status. */
  status: ConnectionStatusRow | null;
  /** Populated for action=initiate. */
  initiate: ConnectionWizardInstructions | null;
}

/* ── Connections ───────────────────────────────────────────────── */

export type BaseConnection = { id: string; connected: boolean };

export interface ServerConnection {
  id: string;
  name: string;
  category: string;
  country: string;
  auth_type: "oauth" | "api_key" | "cert" | "none";
  connected: boolean;
}

/* ── Test-mode mocks ───────────────────────────────────────────── */

/**
 * A single mock response payload. The backend forwards this payload
 * verbatim to whatever consumer would have received the upstream
 * provider's JSON, so any shape the catalog tool accepts as a real
 * response is a valid MockObject.
 */
export type MockObject = Record<string, unknown>;

/**
 * The value paired with a canonical tool name in a session's mocks
 * map. Either a single MockObject (static mock — the same response
 * every call) or an array of MockObject (stateful mock — consumed
 * in order, one per matching call, then `mocks_exhausted` once the
 * list is drained).
 */
export type MockValue = MockObject | MockObject[];

/* ── Session creation ─────────────────────────────────────────── */

export interface CreateSessionRequest {
  servers: string[];
  metadata?: Record<string, string>;
  projectId?: string;
  /**
   * Optional map of canonical tool names to mock responses. Keys are
   * canonical names in the slash form: `^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_-]*$`
   * (e.g. `asaas/create_payment`). The OSS-runtime double-underscore
   * form (`asaas__create_payment`) is a known migration trap — the
   * SDK forwards keys verbatim, so the backend surfaces the
   * canonical-form rejection at validate time rather than the SDK
   * silently rewriting.
   *
   * Values follow the MockValue shape: a single MockObject for a
   * static mock, or a MockObject[] for a stateful mock consumed in
   * order. An empty map (`{}`) is accepted on the wire; strict-mode
   * R3a activates only on non-empty maps.
   */
  mocks?: Record<string, MockValue>;
}

/* ── Tool execution ─────────────────────────────────────────────── */

export interface ToolResult {
  success: boolean;
  data: unknown;
  error: string | null;
  duration: number;
  server: string;
  tool: string;
  tool_call_id?: string;
  called_at?: string;
}

/* ── Natural language send ──────────────────────────────────────── */

export interface SendResult {
  message: string;
  tool_calls: ToolCallRecord[];
  iterations: number;
}

export interface ToolCallRecord {
  id: string;
  tool_name: string;
  server_id: string;
  status: "success" | "error";
  duration_ms: number;
  input: unknown;
  output: unknown;
  error_code: string | null;
}

/* ── Streaming events (sendStream) ─────────────────────────────── */

export type StreamEvent =
  | { type: "user_message"; content: string }
  | { type: "assistant_text"; content: string; iteration: number }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; toolCall: ToolCallRecord }
  | { type: "done"; result: SendResult }
  | { type: "error"; error: string; message?: string };

/* ── Proxy (raw HTTP passthrough) ───────────────────────────────── */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ProxyRequest {
  server: string;
  endpoint: string;
  method: HttpMethod;
  body?: unknown;
  params?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
}

export interface ProxyResult {
  status: number;
  data: unknown;
  headers: Record<string, string>;
  duration: number;
  proxy_call_id?: string;
}

/* ── Auth ─────────────────────────────────────────────────────── */

export interface AuthConfig {
  redirectUri: string;
  scopes?: string;
}

export interface AuthResult {
  linkToken: string;
  authorizeUrl: string;
  expiresAt: string;
}

/* ── Meta-tool registration seam (plugin hook interface) ──────────
 *
 * Canonical, published definition of the meta-tool seam — the fifth plugin
 * hook — that lets any implementation register a named, higher-level tool the
 * runtime dispatches by name. `@codespar/core` re-exports these types from
 * here, so a hook author still imports them from `@codespar/core` alongside
 * the other plugin hooks; this package is the published type surface those
 * definitions are carried on, so an out-of-process implementation that
 * registers a meta-tool can depend on a stable, versioned contract.
 * ─────────────────────────────────────────────────────────────── */

/**
 * Execution context passed to a meta-tool hook.
 *
 * This is the public, strict subset of the context a registrant receives:
 * only the trusted, scope-defining fields cross the boundary. A registrant
 * that needs richer internal context (database handles, provider clients,
 * etc.) constructs it itself, derived ONLY from the trusted `orgId`/
 * `projectId` here — never from agent-supplied input. The core never
 * widens this shape; widening happens inside the registrant.
 */
export interface MetaToolExecutionContext {
  /** Tenant/org the calling session is scoped to (authorization root). */
  orgId: string;
  /** Project the session is scoped to; null for system-wide contexts. */
  projectId: string | null;
  /** The session driving this execution. */
  sessionId: string;
  /** Optional least-privilege agent scope; defaults to the caller. */
  agentId?: string | null;
  /** Whether this runs against live or test rails. */
  environment?: "live" | "test";
  /** Abort signal — registrants SHOULD honor it to cancel in-flight work. */
  signal?: AbortSignal;
}

/**
 * Advertised definition of a meta-tool, fed to tool-listing surfaces
 * (`codespar_list_tools`, the chat-loop catalog) so the tools a runtime
 * advertises track what is actually registered.
 */
export interface MetaToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

/** Result envelope a meta-tool hook returns. */
export interface MetaToolResult {
  /** Identifier of the server/provider that produced the result. */
  server_id: string;
  /** The tool's output payload. */
  output: unknown;
  /** Wall-clock duration of the execution, in milliseconds. */
  duration_ms: number;
}

/**
 * Meta-tool hook — the fifth plugin hook. Lets any implementation register
 * a named, higher-level tool (a "meta-tool") that the runtime dispatches by
 * name through the standard execute path, alongside the four existing hooks
 * (`PolicyHook`/`ObservabilityHook`/`SecretsHook`/`IntegrationHook`).
 *
 * A registered hook runs arbitrary in-process code on the execute path, so
 * it is trusted by construction — treat a third-party registrant with the
 * same scrutiny as any dependency you import and call. The seam does not
 * sandbox registrants.
 */
export interface MetaToolHook {
  /** Diagnostic id for this registrant, e.g. "example". */
  id: string;
  /** Meta-tool names this hook serves. */
  handles: string[];
  /** Optional advertised definitions for tool-listing surfaces. */
  definitions?(): MetaToolDefinition[];
  /** Execute a meta-tool by name with the public execution context. */
  execute(
    name: string,
    input: Record<string, unknown>,
    ctx: MetaToolExecutionContext,
  ): Promise<MetaToolResult>;
}

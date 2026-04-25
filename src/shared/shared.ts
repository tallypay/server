import {
  createEventEmitter,
  type PaymentLifecycleEventType,
} from "@tallypay/core";

export interface TallyPayConfig {
  apiKey?: string;
  facilitatorUrl: string;
  payTo: string;
  price: string;
  network: string;
  asset: string;
  collectorUrl?: string;
  description?: string;
}

export interface FacilitatorVerifyResult {
  valid: boolean;
  reason?: string;
}

export interface FacilitatorSettleResult {
  settled: boolean;
  txHash?: string;
}

export function createTracer(config: TallyPayConfig) {
  const emitter = config.apiKey
    ? createEventEmitter({
        apiKey: config.apiKey,
        collectorUrl: config.collectorUrl,
      })
    : null;

  function emit(
    traceId: string,
    eventType: PaymentLifecycleEventType,
    metadata?: Record<string, unknown>,
  ) {
    emitter?.emit({
      traceId,
      eventType,
      source: "server",
      metadata,
    });
  }

  return { emit };
}

export function buildPaymentRequiredBody(config: TallyPayConfig) {
  return {
    x402Version: 1,
    accepts: [
      {
        scheme: "exact",
        network: config.network,
        asset: config.asset,
        payTo: config.payTo,
        maxAmountRequired: config.price,
        description: config.description,
      },
    ],
  };
}

export async function verifyPayment(
  facilitatorUrl: string,
  paymentSignature: string,
): Promise<FacilitatorVerifyResult> {
  const res = await fetch(`${facilitatorUrl}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: paymentSignature,
    signal: AbortSignal.timeout(10_000),
  });
  return (await res.json()) as FacilitatorVerifyResult;
}

export async function settlePayment(
  facilitatorUrl: string,
  paymentSignature: string,
): Promise<FacilitatorSettleResult> {
  const res = await fetch(`${facilitatorUrl}/settle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: paymentSignature,
    signal: AbortSignal.timeout(30_000),
  });
  return (await res.json()) as FacilitatorSettleResult;
}

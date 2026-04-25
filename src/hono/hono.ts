import type { MiddlewareHandler } from "hono";
import { generateTraceId } from "@tallypay/core";
import {
  type TallyPayConfig,
  createTracer,
  buildPaymentRequiredBody,
  verifyPayment,
  settlePayment,
} from "../shared/shared.js";

export type { TallyPayConfig };

/**
 * Hono middleware for x402 payment gating with lifecycle tracing.
 *
 * If `apiKey` is provided, lifecycle events are emitted to the TallyPay
 * trace collector. If omitted, the middleware still handles x402 payment
 * gating but without tracing.
 */
export function tallypay(config: TallyPayConfig): MiddlewareHandler {
  const tracer = createTracer(config);

  return async function tallyPayMiddleware(c, next) {
    const traceId = generateTraceId();
    const paymentSignature = c.req.header("payment-signature");

    if (!paymentSignature) {
      const paymentRequired = buildPaymentRequiredBody(config);
      const encoded = btoa(JSON.stringify(paymentRequired));

      tracer.emit(traceId, "402_ISSUED", {
        endpoint: c.req.path,
        method: c.req.method,
        price: config.price,
        network: config.network,
      });

      c.header("payment-required", encoded);
      c.header("x-trace-id", traceId);
      return c.json(paymentRequired, 402);
    }

    try {
      tracer.emit(traceId, "VERIFY_REQUESTED", { endpoint: c.req.path });

      const verifyResult = await verifyPayment(
        config.facilitatorUrl,
        paymentSignature,
      );

      tracer.emit(traceId, "VERIFY_RESULT", {
        valid: verifyResult.valid,
        reason: verifyResult.reason,
      });

      if (!verifyResult.valid) {
        tracer.emit(traceId, "PAYMENT_ERROR", {
          step: "verify",
          reason: verifyResult.reason,
        });
        return c.json(
          {
            error: "Payment verification failed",
            reason: verifyResult.reason,
          },
          402,
        );
      }

      tracer.emit(traceId, "SETTLE_REQUESTED", { endpoint: c.req.path });

      const settleResult = await settlePayment(
        config.facilitatorUrl,
        paymentSignature,
      );

      tracer.emit(traceId, "SETTLE_RESULT", {
        settled: settleResult.settled,
        txHash: settleResult.txHash,
      });

      if (!settleResult.settled) {
        tracer.emit(traceId, "PAYMENT_ERROR", { step: "settle" });
        return c.json({ error: "Payment settlement failed" }, 402);
      }

      c.header("x-trace-id", traceId);
      c.header(
        "payment-response",
        btoa(JSON.stringify({ success: true, transaction: settleResult.txHash })),
      );

      tracer.emit(traceId, "PAYMENT_COMPLETE", {
        endpoint: c.req.path,
        txHash: settleResult.txHash,
      });

      await next();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      tracer.emit(traceId, "PAYMENT_ERROR", {
        step: "unknown",
        error: message,
      });
      return c.json({ error: "Payment processing failed" }, 500);
    }
  };
}

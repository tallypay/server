import type { Request, Response, NextFunction } from "express";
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
 * Express middleware for x402 payment gating with lifecycle tracing.
 *
 * If `apiKey` is provided, lifecycle events are emitted to the TallyPay
 * trace collector. If omitted, the middleware still handles x402 payment
 * gating but without tracing.
 */
export function tallypay(config: TallyPayConfig) {
  const tracer = createTracer(config);

  return async function tallyPayMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    const traceId = generateTraceId();
    const paymentSignature = req.headers["payment-signature"] as
      | string
      | undefined;

    if (!paymentSignature) {
      const paymentRequired = buildPaymentRequiredBody(config);
      const encoded = btoa(JSON.stringify(paymentRequired));

      tracer.emit(traceId, "402_ISSUED", {
        endpoint: req.path,
        method: req.method,
        price: config.price,
        network: config.network,
      });

      res.status(402);
      res.setHeader("payment-required", encoded);
      res.setHeader("x-trace-id", traceId);
      res.json(paymentRequired);
      return;
    }

    try {
      tracer.emit(traceId, "VERIFY_REQUESTED", { endpoint: req.path });

      const verifyResult = await verifyPayment(
        config.facilitatorUrl,
        paymentSignature,
      );

      tracer.emit(traceId, "VERIFY_RESULT", {
        valid: verifyResult.valid,
        reason: verifyResult.reason,
      });

      if (!verifyResult.valid) {
        res.status(402);
        res.json({
          error: "Payment verification failed",
          reason: verifyResult.reason,
        });
        tracer.emit(traceId, "PAYMENT_ERROR", {
          step: "verify",
          reason: verifyResult.reason,
        });
        return;
      }

      tracer.emit(traceId, "SETTLE_REQUESTED", { endpoint: req.path });

      const settleResult = await settlePayment(
        config.facilitatorUrl,
        paymentSignature,
      );

      tracer.emit(traceId, "SETTLE_RESULT", {
        settled: settleResult.settled,
        txHash: settleResult.txHash,
      });

      if (!settleResult.settled) {
        res.status(402);
        res.json({ error: "Payment settlement failed" });
        tracer.emit(traceId, "PAYMENT_ERROR", { step: "settle" });
        return;
      }

      res.setHeader("x-trace-id", traceId);
      res.setHeader(
        "payment-response",
        btoa(JSON.stringify({ success: true, transaction: settleResult.txHash })),
      );

      tracer.emit(traceId, "PAYMENT_COMPLETE", {
        endpoint: req.path,
        txHash: settleResult.txHash,
      });

      next();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      tracer.emit(traceId, "PAYMENT_ERROR", {
        step: "unknown",
        error: message,
      });
      res.status(500);
      res.json({ error: "Payment processing failed" });
    }
  };
}

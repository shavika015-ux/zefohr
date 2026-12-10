import {
  randomUUID,
} from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

export type SimulatedPaymentResult = "success" | "failure";

export interface PaymentOrder {
  orderId: string;
  mode: "mock" | "razorpay";
  testMode: boolean;
}

export interface PaymentVerification {
  success: boolean;
  providerPaymentId: string | null;
  method: string | null;
  failureReason: string | null;
}

export interface PaymentProvider {
  readonly mode: "mock" | "razorpay";
  createOrder(paymentId: string, amountMinor: number, currency: string): Promise<PaymentOrder>;
  verifyPayment(
    orderId: string,
    expectedOrderId: string,
    simulation?: SimulatedPaymentResult,
  ): Promise<PaymentVerification>;
  handleWebhook(_payload: unknown, _signature: string): Promise<never>;
  refund(_providerPaymentId: string, _amountMinor: number): Promise<never>;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly mode = "mock" as const;

  async createOrder(
    paymentId: string,
    _amountMinor: number,
    _currency: string,
  ): Promise<PaymentOrder> {
    this.assertAllowed();
    return {
      orderId: `mock_${paymentId}_${randomUUID()}`,
      mode: "mock",
      testMode: true,
    };
  }

  async verifyPayment(
    orderId: string,
    expectedOrderId: string,
    simulation: SimulatedPaymentResult = "success",
  ): Promise<PaymentVerification> {
    this.assertAllowed();
    if (!orderId || orderId !== expectedOrderId || !orderId.startsWith("mock_")) {
      return {
        success: false,
        providerPaymentId: null,
        method: null,
        failureReason: "The test checkout session is invalid.",
      };
    }
    if (simulation === "failure") {
      return {
        success: false,
        providerPaymentId: null,
        method: "test",
        failureReason: "Simulated payment failure.",
      };
    }
    return {
      success: true,
      providerPaymentId: `test_${randomUUID()}`,
      method: "test",
      failureReason: null,
    };
  }

  async handleWebhook(): Promise<never> {
    throw new ServiceUnavailableException("Mock payments do not accept webhooks.");
  }

  async refund(): Promise<never> {
    throw new ServiceUnavailableException("Mock payments do not process refunds.");
  }

  private assertAllowed() {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_MOCK_PAYMENTS !== "true"
    ) {
      throw new ServiceUnavailableException(
        "Mock payments are disabled in production.",
        "MOCK_PAYMENTS_DISABLED",
      );
    }
  }
}

export class RazorpayProvider implements PaymentProvider {
  readonly mode = "razorpay" as const;

  async createOrder(): Promise<never> {
    throw new ServiceUnavailableException(
      "Razorpay is not connected. Configure the later payment phase before enabling it.",
    );
  }

  async verifyPayment(): Promise<never> {
    throw new ServiceUnavailableException("Razorpay verification is not implemented.");
  }

  async handleWebhook(): Promise<never> {
    throw new ServiceUnavailableException("Razorpay webhooks are not implemented.");
  }

  async refund(): Promise<never> {
    throw new ServiceUnavailableException("Razorpay refunds are not implemented.");
  }
}

export function getPaymentProvider(): PaymentProvider {
  const mode = process.env.PAYMENT_MODE ?? "mock";
  if (mode === "mock") return new MockPaymentProvider();
  if (mode === "razorpay") return new RazorpayProvider();
  throw new ServiceUnavailableException("PAYMENT_MODE must be mock or razorpay.");
}

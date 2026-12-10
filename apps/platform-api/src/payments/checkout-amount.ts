import { BadRequestException } from "@nestjs/common";

const assertSafeMinorAmount = (amount: bigint) => {
  if (amount < 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new BadRequestException("Plan price is outside the supported range.");
  }
  return Number(amount);
};

export function calculateCheckoutAmounts(
  priceMinor: string,
  taxBasisPoints: number,
  quantity = 1,
) {
  if (!/^\d+$/.test(priceMinor) || !Number.isInteger(taxBasisPoints) ||
      taxBasisPoints < 0 || taxBasisPoints > 10_000 ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
    throw new BadRequestException("Plan pricing is not configured correctly.");
  }
  const amount = BigInt(priceMinor) * BigInt(quantity);
  const tax = (amount * BigInt(taxBasisPoints) + 5_000n) / 10_000n;
  return {
    amountMinor: assertSafeMinorAmount(amount),
    taxMinor: assertSafeMinorAmount(tax),
    totalMinor: assertSafeMinorAmount(amount + tax),
  };
}

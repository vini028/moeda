export interface MintConfirmationInput {
  settlementId: string;
  accountId: string;
  currency: string;
  amount: string;
}

export interface PayoutInput {
  settlementId: string;
  accountId: string;
  currency: string;
  amount: string;
}

export interface GatewayResult {
  externalReference: string;
}

/** External mint confirmation boundary; swapped for a double in tests. */
export abstract class SettlementGateway {
  abstract confirmMint(input: MintConfirmationInput): Promise<GatewayResult>;
}

/** External burn payout boundary. Must be idempotent by settlementId. */
export abstract class PayoutGateway {
  abstract payout(input: PayoutInput): Promise<GatewayResult>;
}

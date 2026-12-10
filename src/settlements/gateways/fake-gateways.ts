import { Injectable, Logger } from '@nestjs/common';
import type {
  GatewayResult,
  MintConfirmationInput,
  PayoutInput,
  PayoutGateway,
  SettlementGateway,
} from './gateway.interfaces';

/**
 * Learning-mode gateway. GATEWAY_MODE=fake (default) never touches an external
 * provider: it returns a deterministic reference derived from settlementId, so
 * retries are naturally idempotent.
 */
@Injectable()
export class FakeSettlementGateway implements SettlementGateway {
  private static readonly results = new Map<string, GatewayResult>();
  private readonly logger = new Logger(FakeSettlementGateway.name);

  async confirmMint(input: MintConfirmationInput): Promise<GatewayResult> {
    const existing = FakeSettlementGateway.results.get(input.settlementId);
    if (existing) {
      return existing;
    }
    const result = { externalReference: `fake-mint-${input.settlementId}` };
    FakeSettlementGateway.results.set(input.settlementId, result);
    this.logger.debug(`Mint fake confirmado para ${input.settlementId}.`);
    return result;
  }
}

@Injectable()
export class FakePayoutGateway implements PayoutGateway {
  private static readonly results = new Map<string, GatewayResult>();
  private readonly logger = new Logger(FakePayoutGateway.name);

  async payout(input: PayoutInput): Promise<GatewayResult> {
    const existing = FakePayoutGateway.results.get(input.settlementId);
    if (existing) {
      return existing;
    }
    const result = { externalReference: `fake-payout-${input.settlementId}` };
    FakePayoutGateway.results.set(input.settlementId, result);
    this.logger.debug(`Payout fake executado para ${input.settlementId}.`);
    return result;
  }
}

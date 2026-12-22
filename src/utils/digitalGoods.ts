/**
 * Safe Web Digital Goods API helper for Google Play Billing inside
 * PWABuilder / Bubblewrap Trusted Web Activity (TWA) Android apps.
 *
 * Compatible with existing backend verification endpoints:
 * - POST /api/billing/verify-play-purchase
 * - POST /api/billing/restore-purchases
 *
 * Never simulates purchases, offers, or free trials outside a real TWA.
 */

export const PLAY_BILLING_PAYMENT_METHOD = 'https://play.google.com/billing';

export interface DigitalGoodsItemDetails {
  itemId: string;
  title: string;
  description?: string;
  price?: {
    currency: string;
    value: string;
  };
  subscriptionPeriod?: string;
  freeTrialPeriod?: string;
  introductoryPricePeriod?: string;
  introductoryPrice?: {
    currency: string;
    value: string;
  };
}

export interface DigitalGoodsPurchaseDetails {
  itemId: string;
  purchaseToken: string;
}

export interface DigitalGoodsService {
  getDetails(itemIds: string[]): Promise<DigitalGoodsItemDetails[]>;
  listPurchases(): Promise<DigitalGoodsPurchaseDetails[]>;
  listPurchaseHistory?(): Promise<DigitalGoodsPurchaseDetails[]>;
}

type WindowWithDigitalGoods = Window & {
  getDigitalGoodsService?: (paymentMethod: string) => Promise<DigitalGoodsService>;
};

export function isDigitalGoodsApiAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDigitalGoods).getDigitalGoodsService === 'function'
  );
}

export async function getPlayDigitalGoodsService(): Promise<DigitalGoodsService | null> {
  if (!isDigitalGoodsApiAvailable()) return null;
  try {
    return await (window as WindowWithDigitalGoods).getDigitalGoodsService!(
      PLAY_BILLING_PAYMENT_METHOD
    );
  } catch {
    return null;
  }
}

export async function getDigitalGoodsDetails(
  productIds: string[]
): Promise<DigitalGoodsItemDetails[]> {
  const service = await getPlayDigitalGoodsService();
  if (!service || productIds.length === 0) return [];
  try {
    return await service.getDetails(productIds);
  } catch {
    return [];
  }
}

/**
 * Returns real active Google Play purchases returned by Chrome's Digital Goods API
 * inside an installed TWA, mapped to the exact shape expected by
 * POST /api/billing/restore-purchases.
 */
export async function listDigitalGoodsPurchases(): Promise<
  Array<{ productId: string; purchaseToken: string }>
> {
  const service = await getPlayDigitalGoodsService();
  if (!service) return [];
  try {
    const purchases = await service.listPurchases();
    return purchases
      .filter((p) => Boolean(p.itemId) && Boolean(p.purchaseToken))
      .map((p) => ({
        productId: p.itemId,
        purchaseToken: p.purchaseToken,
      }));
  } catch {
    return [];
  }
}

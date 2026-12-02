/** The server request can still commit after this client deadline. Never mint
 * a new attempt identity when falling back to the durable local queue. */
export const POS_CHECKOUT_TIMEOUT_MS = 8000;

export class PosCheckoutTimeout extends Error {
  constructor() { super('Checkout request timed out'); }
}

export async function withPosCheckoutTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PosCheckoutTimeout()), POS_CHECKOUT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function isPosTransportError(error: unknown): boolean {
  if (error instanceof PosCheckoutTimeout) return true;
  if (!(error instanceof Error)) return false;
  return /(?:failed to fetch|fetch failed|load failed|network(?:error| error| request| reset| unavailable)|connection (?:lost| reset| refused)|offline|timed?\s*out)/i.test(error.message)
    || error.name === 'NetworkError' || error.name === 'AbortError';
}

export function canCaptureCashOffline(input: {
  paymentStatus: string; paymentMethods: readonly string[]; customerId: string;
  loyaltyPoints: number; references: readonly string[]; requiresApproval: boolean;
}): boolean {
  return input.paymentStatus === 'PAID' && input.paymentMethods.length === 1
    && input.paymentMethods[0] === 'CASH' && !input.customerId && input.loyaltyPoints === 0
    && input.references.every(ref => !ref.trim()) && !input.requiresApproval;
}

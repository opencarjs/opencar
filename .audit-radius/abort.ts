// Cancelling without AbortSignal.any() and throwIfAborted(), which arrived years after AbortController.

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const reason: unknown = signal.reason;
  // Only old browsers leave the reason undefined. Anything else, even null, was the caller's choice.
  // oxlint-disable-next-line typescript/only-throw-error -- so it goes back to the caller as it came
  throw reason === undefined ? new DOMException('Loading was cancelled', 'AbortError') : reason;
}

/** A signal that aborts as soon as either of two does. */
export function eitherSignal(a: AbortSignal, b: AbortSignal | undefined): AbortSignal {
  if (!b) return a;
  const controller = new AbortController();
  for (const source of [a, b]) {
    const follow = (): void => controller.abort(source.reason);
    if (source.aborted) follow();
    else source.addEventListener('abort', follow, { once: true, signal: controller.signal });
  }
  return controller.signal;
}

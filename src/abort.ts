// Cancelling without AbortSignal.any() and throwIfAborted(), which arrived years after AbortController.

export function throwIfAborted(signal: AbortSignal | undefined): void {
  // oxlint-disable-next-line typescript/only-throw-error -- callers may abort with any reason, and get that one back
  if (signal?.aborted) throw (signal.reason as unknown) ?? new DOMException('Loading was cancelled', 'AbortError');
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

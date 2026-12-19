/** A typed engine failure raised by a terminal client. */
import type { ErrorCode } from './protocol';

export class RpcCallError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RpcCallError';
  }
}

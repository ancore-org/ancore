export type ErrorKind = 'network' | 'server' | 'configuration' | 'unknown';

export type HistoryError = {
  kind: ErrorKind;
  message: string;
  statusCode?: number;
};

const httpStatusPattern = /\b(?:http|status(?: code)?|server returned)\b:?\s*(\d{3})\b(?!\.\d)/;

/**
 * Detects error type from adapter failure
 * - Network errors: connection failures, timeouts
 * - Server errors: 4xx/5xx HTTP responses
 * - Configuration errors: missing INDEXER_URL
 * - Unknown: other errors
 */
export const detectErrorKind = (error: unknown): HistoryError => {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();

    // Read the response status first, since the response body can mention network failures.
    // Custom adapters may only provide a message with an HTTP status.
    const statusCode =
      'status' in error ? error.status : Number(message.match(httpStatusPattern)?.[1]);
    if (
      typeof statusCode === 'number' &&
      Number.isInteger(statusCode) &&
      statusCode >= 400 &&
      statusCode <= 599
    ) {
      return {
        kind: 'server',
        message: error.message,
        statusCode,
      };
    }

    // Network errors
    if (
      message.includes('network') ||
      message.includes('fetch') ||
      message.includes('timeout') ||
      message.includes('offline') ||
      message.includes('econnrefused') ||
      message.includes('enotfound')
    ) {
      return {
        kind: 'network',
        message: error.message,
      };
    }

    // Configuration errors
    if (
      message.includes('indexer_url') ||
      message.includes('indexer url') ||
      message.includes('not configured') ||
      message.includes('missing config')
    ) {
      return {
        kind: 'configuration',
        message: error.message,
      };
    }
  }

  const errorMessage = error instanceof Error ? error.message : String(error);
  return {
    kind: 'unknown',
    message: errorMessage || 'Unable to load transactions.',
  };
};

import React from 'react';
import type { SessionTypes } from '@walletconnect/types';

export interface SignXdrRequest {
  id: number;
  topic: string;
  method: 'stellar_signXDR' | 'stellar_signAndSubmitXDR' | 'stellar_signMessage';
  params: { xdr?: string; description?: string; message?: string };
  session: SessionTypes.Struct;
}

interface SignXdrApprovalSheetProps {
  request: SignXdrRequest;
  status: 'pending' | 'success';
  onApprove: () => void;
  onReject: () => void;
}

export const SignXdrApprovalSheet: React.FC<SignXdrApprovalSheetProps> = ({
  request,
  status,
  onApprove,
  onReject,
}) => {
  const dappName = request.session.peer?.metadata?.name ?? 'Unknown dApp';
  const isMessage = request.method === 'stellar_signMessage';
  const description = isMessage
    ? request.params.message
    : request.params.description ?? 'Review this transaction before signing.';

  if (status === 'success') {
    return (
      <div className="sign-xdr-sheet" data-testid="sign-xdr-sheet">
        <h2>{isMessage ? 'Message Signed' : 'Transaction Signed'}</h2>
        <p>
          {isMessage
            ? 'The message was signed successfully.'
            : 'The transaction was signed successfully.'}
        </p>
      </div>
    );
  }

  return (
    <div className="sign-xdr-sheet" data-testid="sign-xdr-sheet">
      <h2>{isMessage ? 'Approve Message Signature' : 'Approve Transaction'}</h2>
      <p className="dapp-name">{dappName}</p>
      <p>{description}</p>
      <div className="action-buttons">
        <button type="button" onClick={onReject}>
          Reject
        </button>
        <button type="button" onClick={onApprove}>
          Approve
        </button>
      </div>
    </div>
  );
};

export function parseSignXdrRequest(event: Record<string, unknown>): SignXdrRequest {
  const rawId = event.id;
  let id: number;
  if (typeof rawId === 'number' && Number.isSafeInteger(rawId)) {
    id = rawId;
  } else if (typeof rawId === 'string' && rawId.trim().length > 0) {
    const parsedId = Number(rawId);
    if (!Number.isSafeInteger(parsedId)) {
      throw new Error('Invalid or missing WalletConnect request id');
    }
    id = parsedId;
  } else {
    throw new Error('Invalid or missing WalletConnect request id');
  }

  const rawTopic = event.topic;
  if (typeof rawTopic !== 'string' || rawTopic.trim().length === 0) {
    throw new Error('Invalid or missing WalletConnect request topic');
  }
  const topic = rawTopic.trim();
  const params = (event.params as SignXdrRequest['params'] | undefined) ?? {};
  const method = (event as { method?: string }).method;
  if (
    method !== 'stellar_signXDR' &&
    method !== 'stellar_signAndSubmitXDR' &&
    method !== 'stellar_signMessage'
  ) {
    throw new Error('Unsupported signing request method');
  }
  if (method === 'stellar_signMessage' && typeof params.message !== 'string') {
    throw new Error('Missing message parameter');
  }
  const session = (event.session ?? {}) as SessionTypes.Struct;

  return {
    id,
    topic,
    method,
    params,
    session,
  };
}

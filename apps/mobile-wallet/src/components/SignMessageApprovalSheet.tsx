import React from 'react';
import type { SessionTypes } from '@walletconnect/types';

export interface SignMessageRequest {
  id: number;
  topic: string;
  params: { message: string };
  session: SessionTypes.Struct;
}

interface SignMessageApprovalSheetProps {
  request: SignMessageRequest;
  onApprove: () => void;
  onReject: () => void;
}

export const SignMessageApprovalSheet: React.FC<SignMessageApprovalSheetProps> = ({
  request,
  onApprove,
  onReject,
}) => {
  const dappName = request.session.peer?.metadata?.name ?? 'Unknown dApp';

  return (
    <div className="sign-message-sheet" data-testid="sign-message-sheet">
      <h2>Approve Message Signature</h2>
      <p className="dapp-name">{dappName}</p>
      <p className="sign-message-text">{request.params.message}</p>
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

export function parseSignMessageRequest(event: Record<string, unknown>): SignMessageRequest {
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

  const params = (event.params ?? {}) as { message?: unknown };
  if (typeof params.message !== 'string' || params.message.length === 0) {
    throw new Error('Missing message parameter');
  }

  const session = (event.session ?? {}) as SessionTypes.Struct;

  return {
    id,
    topic,
    params: { message: params.message },
    session,
  };
}

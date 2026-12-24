import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WalletKitProvider, useWalletConnect } from '../WalletKitProvider';
import { SessionTypes } from '@walletconnect/types';

// Mock WalletKit implementation for testing
const createMockWalletKit = () => {
  let sessions: Record<string, SessionTypes.Struct> = {};
  const listeners: Record<string, (() => void)[]> = {};

  return {
    init: jest.fn().mockResolvedValue(undefined),
    pair: jest.fn().mockResolvedValue(undefined),
    approveSession: jest.fn().mockImplementation(async (params: any) => {
      sessions[params.id] = {
        topic: `topic-${params.id}`,
        peer: { metadata: { name: 'Test dApp' } },
        namespaces: params.namespaces,
      } as SessionTypes.Struct;
    }),
    rejectSession: jest.fn().mockResolvedValue(undefined),
    respondSessionRequest: jest.fn().mockResolvedValue(undefined),
    disconnectSession: jest.fn().mockImplementation(async (params: any) => {
      delete sessions[params.topic];
    }),
    getActiveSessions: jest.fn(() => sessions),
    on: jest.fn((event: string, callback: (...args: unknown[]) => void) => {
      if (!listeners[event]) {
        listeners[event] = [];
      }
      listeners[event].push(callback as () => void);
    }),
    off: jest.fn((event: string, callback: (...args: unknown[]) => void) => {
      if (listeners[event]) {
        listeners[event] = listeners[event].filter((cb) => cb !== callback);
      }
    }),
    // Helper for tests to trigger events
    triggerEvent: (event: string, ...args: unknown[]) => {
      listeners[event]?.forEach((cb) => (cb as (...a: unknown[]) => void)(...args));
    },
  };
};

describe('WalletKitProvider', () => {
  it('should initialize with provided walletKit instance', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    const TestComponent = () => {
      const { isInitialized } = useWalletConnect();
      return <div>{isInitialized ? 'Initialized' : 'Not Initialized'}</div>;
    };

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <TestComponent />
      </WalletKitProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Initialized')).toBeInTheDocument();
    });
  });

  it('should pair with a URI', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    const TestComponent = () => {
      const { pair, isInitialized } = useWalletConnect();

      React.useEffect(() => {
        if (isInitialized) {
          pair('wc:test-uri');
        }
      }, [isInitialized, pair]);

      return <div>Test</div>;
    };

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <TestComponent />
      </WalletKitProvider>
    );

    await waitFor(() => {
      expect(mockWalletKit.pair).toHaveBeenCalledWith({ uri: 'wc:test-uri' });
    });
  });

  it('should approve a session proposal', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    const TestComponent = () => {
      const { approveSession, isInitialized } = useWalletConnect();

      React.useEffect(() => {
        if (isInitialized) {
          const proposal = {
            id: 123,
            params: {
              requiredNamespaces: {
                stellar: {
                  chains: ['stellar:pubnet'],
                  methods: ['stellar_signXDR'],
                  events: [],
                },
              },
            },
          };
          approveSession(proposal);
        }
      }, [isInitialized, approveSession]);

      return <div>Test</div>;
    };

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <TestComponent />
      </WalletKitProvider>
    );

    await waitFor(() => {
      expect(mockWalletKit.approveSession).toHaveBeenCalled();
    });
  });

  it('should reject a session proposal', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    const TestComponent = () => {
      const { rejectSession, isInitialized } = useWalletConnect();

      React.useEffect(() => {
        if (isInitialized) {
          const proposal = { id: 123 };
          rejectSession(proposal);
        }
      }, [isInitialized, rejectSession]);

      return <div>Test</div>;
    };

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <TestComponent />
      </WalletKitProvider>
    );

    await waitFor(() => {
      expect(mockWalletKit.rejectSession).toHaveBeenCalledWith({
        id: 123,
        reason: {
          code: 4001,
          message: 'User rejected the session proposal',
        },
      });
    });
  });

  it('should disconnect a session', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    const TestComponent = () => {
      const { disconnectSession, isInitialized } = useWalletConnect();

      React.useEffect(() => {
        if (isInitialized) {
          disconnectSession('test-topic');
        }
      }, [isInitialized, disconnectSession]);

      return <div>Test</div>;
    };

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <TestComponent />
      </WalletKitProvider>
    );

    await waitFor(() => {
      expect(mockWalletKit.disconnectSession).toHaveBeenCalledWith({
        topic: 'test-topic',
        reason: {
          code: 6000,
          message: 'User disconnected the session',
        },
      });
    });
  });

  it('should throw error when useWalletConnect is used outside provider', () => {
    const TestComponent = () => {
      try {
        useWalletConnect();
        return <div>No Error</div>;
      } catch {
        return <div>Error Thrown</div>;
      }
    };

    render(<TestComponent />);

    expect(screen.getByText('Error Thrown')).toBeInTheDocument();
  });

  it('shows sign auth entry approval sheet on session_request', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    // Real base64-encoded SorobanAuthorizationEntry XDR (single invocation, no args),
    // generated with @stellar/stellar-sdk - not a synthetic ASCII byte pattern.
    const entryXdr =
      'AAAAAAAAAAAAAAABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEAAAAIdHJhbnNmZXIAAAAAAAAAAA==';

    mockWalletKit.getActiveSessions.mockReturnValue({
      'topic-auth': {
        topic: 'topic-auth',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
    });

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <div>child</div>
      </WalletKitProvider>
    );

    mockWalletKit.triggerEvent('session_request', {
      id: 42,
      topic: 'topic-auth',
      session: {
        topic: 'topic-auth',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
      params: {
        request: {
          method: 'stellar_signAuthEntry',
          params: { authEntry: entryXdr },
        },
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('sign-auth-entry-sheet')).toBeInTheDocument();
    });
  });

  it('explicitly rejects a stellar_signAuthEntry request with unparseable XDR', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const malformedEntryXdr = Buffer.from('not a real xdr payload').toString('base64');

    mockWalletKit.getActiveSessions.mockReturnValue({
      'topic-auth': {
        topic: 'topic-auth',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
    });

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <div>child</div>
      </WalletKitProvider>
    );

    mockWalletKit.triggerEvent('session_request', {
      id: 43,
      topic: 'topic-auth',
      session: {
        topic: 'topic-auth',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
      params: {
        request: {
          method: 'stellar_signAuthEntry',
          params: { authEntry: malformedEntryXdr },
        },
      },
    });

    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          topic: 'topic-auth',
          response: expect.objectContaining({
            id: 43,
            error: expect.objectContaining({ code: 4001 }),
          }),
        })
      );
    });

    expect(screen.queryByTestId('sign-auth-entry-sheet')).not.toBeInTheDocument();
  });

  it('responds with a JSON-RPC error when stellar_signXDR has a malformed request id', async () => {
    const mockWalletKit = createMockWalletKit() as any;

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <div>child</div>
      </WalletKitProvider>
    );

    mockWalletKit.triggerEvent('session_request', {
      id: 'abc',
      topic: 'topic-xdr',
      session: {
        topic: 'topic-xdr',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
      params: {
        request: {
          method: 'stellar_signXDR',
          params: { xdr: 'AAAA' },
        },
      },
    });

    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith({
        topic: 'topic-xdr',
        response: {
          id: 'abc',
          jsonrpc: '2.0',
          error: {
            code: 4001,
            message: 'Invalid or missing WalletConnect request id',
          },
        },
      });
    });

    expect(screen.queryByTestId('sign-xdr-sheet')).not.toBeInTheDocument();
  });

  it('does not leave an unhandled rejection when responding to a malformed signXDR request fails', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    mockWalletKit.respondSessionRequest.mockRejectedValueOnce(new Error('Invalid response'));

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
        <div>child</div>
      </WalletKitProvider>
    );

    mockWalletKit.triggerEvent('session_request', {
      id: 'abc',
      topic: 'topic-xdr',
      session: {
        topic: 'topic-xdr',
        peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
        namespaces: {},
      },
      params: {
        request: {
          method: 'stellar_signXDR',
          params: { xdr: 'AAAA' },
        },
      },
    });

    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledTimes(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('sign-xdr-sheet')).not.toBeInTheDocument();
  });

<<<<<<< HEAD
  it('waits for approval before signing a stellar_signMessage request', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const session = {
      topic: 'topic-message',
      peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
      namespaces: {},
    };
    mockWalletKit.getActiveSessions.mockReturnValue({ 'topic-message': session });
    const signMessage = jest.fn().mockResolvedValue({ signature: 'signed-message' });
    const stellarHandlers = {
      handleStellarSignXDR: jest.fn(),
      handleStellarSignAndSubmitXDR: jest.fn(),
      handleStellarSignMessage: signMessage,
      handleStellarSignAuthEntry: jest.fn(),
    };
=======
  it('queues signXDR approvals and responds to each request in order', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const session = {
      topic: 'topic-queue',
      peer: { metadata: { name: 'Queue dApp', url: 'https://queue.example' } },
      namespaces: {},
    };
    mockWalletKit.getActiveSessions.mockReturnValue({ 'topic-queue': session });

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
  it('requires approval before signing a stellar_signMessage request', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const session = {
      topic: 'topic-message',
      peer: { metadata: { name: 'Message dApp', url: 'https://message.example' } },
      namespaces: {},
    };
    const signMessage = jest.fn().mockResolvedValue({ signature: 'signed-message' });
    mockWalletKit.getActiveSessions.mockReturnValue({ 'topic-message': session });
>>>>>>> origin/main

    render(
      <WalletKitProvider
        projectId="test-project-id"
        walletKitInstance={mockWalletKit}
<<<<<<< HEAD
        stellarHandlers={stellarHandlers}
=======
        stellarHandlers={{ handleStellarSignMessage: signMessage } as any}
>>>>>>> origin/main
      >
        <div>child</div>
      </WalletKitProvider>
    );

<<<<<<< HEAD
=======
    const sendSignRequest = (id: number, description: string) => {
      mockWalletKit.triggerEvent('session_request', {
        id,
        topic: 'topic-queue',
        session,
        params: {
          request: {
            method: 'stellar_signXDR',
            params: { xdr: 'AAAA', description },
          },
        },
      });
    };

    sendSignRequest(51, 'First transaction');
    sendSignRequest(52, 'Second transaction');

    expect(await screen.findByText('First transaction')).toBeInTheDocument();
    expect(screen.queryByText('Second transaction')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));

    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith({
        topic: 'topic-queue',
        response: {
          id: 51,
          jsonrpc: '2.0',
          error: { code: 4001, message: 'User rejected the request' },
        },
      });
    });
    expect(await screen.findByText('Second transaction')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith({
        topic: 'topic-queue',
        response: {
          id: 52,
          jsonrpc: '2.0',
          result: { signedXdr: 'mock-signed-xdr' },
>>>>>>> origin/main
    mockWalletKit.triggerEvent('session_request', {
      id: 44,
      topic: 'topic-message',
      session,
      params: {
        request: {
          method: 'stellar_signMessage',
<<<<<<< HEAD
          params: { message: 'Sign this message' },
=======
          params: { message: 'Please sign this exact text.' },
>>>>>>> origin/main
        },
      },
    });

<<<<<<< HEAD
    await waitFor(() => {
      expect(screen.getByTestId('sign-message-sheet')).toBeInTheDocument();
    });
    expect(screen.getByText('Sign this message')).toBeInTheDocument();
    expect(signMessage).not.toHaveBeenCalled();
    expect(mockWalletKit.respondSessionRequest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Approve'));

    await waitFor(() => {
      expect(signMessage).toHaveBeenCalledWith({ message: 'Sign this message' }, session);
    });
    await waitFor(() => {
=======
    expect(await screen.findByText('Approve Message Signature')).toBeInTheDocument();
    expect(screen.getByText('Please sign this exact text.')).toBeInTheDocument();
    expect(signMessage).not.toHaveBeenCalled();
    expect(mockWalletKit.respondSessionRequest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(signMessage).toHaveBeenCalledWith({ message: 'Please sign this exact text.' }, session);
>>>>>>> origin/main
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith({
        topic: 'topic-message',
        response: {
          id: 44,
          jsonrpc: '2.0',
          result: { signature: 'signed-message' },
        },
      });
    });
<<<<<<< HEAD
    await waitFor(() => {
      expect(screen.queryByTestId('sign-message-sheet')).not.toBeInTheDocument();
    });
  });

  it('rejects a declined stellar_signMessage request with error 4001 and no signature', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const session = {
      topic: 'topic-message',
      peer: { metadata: { name: 'WC dApp', url: 'https://wc.example' } },
      namespaces: {},
    };
    mockWalletKit.getActiveSessions.mockReturnValue({ 'topic-message': session });
    const signMessage = jest.fn();
    const stellarHandlers = {
      handleStellarSignXDR: jest.fn(),
      handleStellarSignAndSubmitXDR: jest.fn(),
      handleStellarSignMessage: signMessage,
      handleStellarSignAuthEntry: jest.fn(),
    };

    render(
      <WalletKitProvider
        projectId="test-project-id"
        walletKitInstance={mockWalletKit}
        stellarHandlers={stellarHandlers}
      >
=======
  });

  it('returns error 4001 when a stellar_signMessage request is rejected', async () => {
    const mockWalletKit = createMockWalletKit() as any;
    const session = {
      topic: 'topic-message',
      peer: { metadata: { name: 'Message dApp', url: 'https://message.example' } },
      namespaces: {},
    };
    mockWalletKit.getActiveSessions.mockReturnValue({ 'topic-message': session });

    render(
      <WalletKitProvider projectId="test-project-id" walletKitInstance={mockWalletKit}>
>>>>>>> origin/main
        <div>child</div>
      </WalletKitProvider>
    );

    mockWalletKit.triggerEvent('session_request', {
      id: 45,
      topic: 'topic-message',
      session,
      params: {
        request: {
          method: 'stellar_signMessage',
<<<<<<< HEAD
          params: { message: 'Sign this message' },
=======
          params: { message: 'Do not sign without consent.' },
>>>>>>> origin/main
        },
      },
    });

<<<<<<< HEAD
    await waitFor(() => {
      expect(screen.getByTestId('sign-message-sheet')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Reject'));
=======
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
>>>>>>> origin/main

    await waitFor(() => {
      expect(mockWalletKit.respondSessionRequest).toHaveBeenCalledWith({
        topic: 'topic-message',
        response: {
          id: 45,
          jsonrpc: '2.0',
          error: { code: 4001, message: 'User rejected the request' },
        },
      });
    });
<<<<<<< HEAD
    expect(signMessage).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByTestId('sign-message-sheet')).not.toBeInTheDocument();
    });
=======
>>>>>>> origin/main
  });
});

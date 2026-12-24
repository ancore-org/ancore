import { MobileAppRoot } from '@ancore/mobile-wallet';
import { getHostEnv } from './env';

/**
 * Host environment passed into the mobile wallet.
 *
 * In Expo, `process.env.EXPO_PUBLIC_*` values are inlined at build time, so
 * reading them here works in release builds as well as in development.
 */
const hostEnv: Record<string, string | undefined> = {
  ANCORE_ACCOUNT_CONTRACT_ID: process.env.EXPO_PUBLIC_ANCORE_ACCOUNT_CONTRACT_ID,
  ANCORE_RPC_URL: process.env.EXPO_PUBLIC_ANCORE_RPC_URL,
  ANCORE_NETWORK: process.env.EXPO_PUBLIC_ANCORE_NETWORK,
};

export default function App() {
<<<<<<< HEAD
  return <MobileAppRoot env={hostEnv} />;
}
=======
  return <MobileAppRoot env={getHostEnv()} />;
}
>>>>>>> origin/main

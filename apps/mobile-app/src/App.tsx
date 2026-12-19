import { MobileAppRoot } from '@ancore/mobile-wallet';
import { getHostEnv } from './env';

export default function App() {
  return <MobileAppRoot env={getHostEnv()} />;
}

import { Dashboard } from '../components/dashboard';
import { buildDemoHistory } from '../lib/demo-history';

export default async function Page() {
  return <Dashboard demo={await buildDemoHistory()} />;
}

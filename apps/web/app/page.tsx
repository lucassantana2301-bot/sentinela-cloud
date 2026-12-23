import { Dashboard } from '../components/dashboard';
import { buildAwsDemoHistory, buildDemoHistory } from '../lib/demo-history';

export default async function Page() {
  return <Dashboard demo={await buildDemoHistory()} awsDemo={await buildAwsDemoHistory()} />;
}

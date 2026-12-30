/** Check the full chain of pinned inputs in the private replay root. */
import { unwindSources } from '../../../../../scripts/bots/smart-unwind-ledger';
process.stdout.write(JSON.stringify(unwindSources()));

import { runUpdate } from './update.js';
import { startManaged } from './update-managed.js';

try {
  const args = process.argv.slice(2);
  if (args[0] === '--start') await startManaged(args.slice(1));
  else process.exitCode = await runUpdate(args);
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : 'update_failed') + '\n');
  process.exitCode = 1;
}

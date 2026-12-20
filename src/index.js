// The entry point the runner starts, with the Node.js 24 runtime of action.yml.
import { main } from './main.js';

process.exitCode = await main();

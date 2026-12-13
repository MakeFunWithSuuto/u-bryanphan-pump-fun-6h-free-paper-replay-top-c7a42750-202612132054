// Entrypoint for the deterministic Pump.fun 6h paper-replay bot.
// Speaks agent-fun/replay/v2 over stdin/stdout via the vendored SDK shim.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());

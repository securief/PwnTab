import { z } from 'zod';

// Disable Zod v4 JIT code generation so it never probes `Function('')`
// under Firefox MV3's `script-src 'self'` Content Security Policy.
z.config({ jitless: true });

export { z };

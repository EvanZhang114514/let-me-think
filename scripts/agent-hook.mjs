#!/usr/bin/env node
import { runCli } from '../packages/antigravity-plugin/scripts/hook.mjs';

await runCli(process.argv.slice(2));
